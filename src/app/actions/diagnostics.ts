"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import {
  db,
  encounter,
  labOrder,
  labResult,
  labSample,
  patient,
  radiologyOrder,
  radiologyReport,
  service, first } from "@/lib/db";
import { authorize, getCurrentUser } from "@/lib/auth";
import { RADIOLOGY_STATUS, SPECIMENS } from "@/lib/constants";
import {
  deriveFlag,
  refText,
  sampleNo,
  templateFor,
  type Specimen,
} from "@/app/(app)/lab/_lib/analytes";
import { nextSampleSerial } from "@/app/(app)/lab/_lib/queries";
import { inferModality, type RadiologyStage } from "@/app/(app)/radiology/_lib/studies";
import { flash } from "@/lib/flash";

/**
 * Every mutation the laboratory and radiology desks make.
 *
 * Forward-only, without exception. A sample is collected once, a result is
 * entered once, a report is released once, a study is performed then reported.
 * Nothing here updates a value that already exists, and every status write is
 * guarded so a stale tab or a double submit cannot drag a record backwards.
 */

const num = (fd: FormData, key: string) => Number(fd.get(key));
const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

/** Internal navigation target, defaulting safely if the field is absent. */
function backTo(fd: FormData, fallback: string): string {
  const to = str(fd, "returnTo");
  return to.startsWith("/") ? to : fallback;
}

/* ══ Laboratory ═══════════════════════════════════════════════════════════ */

/**
 * §Sample collection. Records what was drawn, the sticker number that goes on
 * the tube, and who drew it. An order that already has a sample is left exactly
 * as it is — the tube is not re-labelled.
 */
export async function collectSample(fd: FormData) {
  await authorize(["lab"]);
  const labOrderId = num(fd, "labOrderId");
  const order = await db.select().from(labOrder).where(eq(labOrder.id, labOrderId)).then(first);

  if (order) {
    const existing = await db
          .select({ id: labSample.id })
          .from(labSample)
          .where(eq(labSample.labOrderId, labOrderId)).then(first);

    if (!existing) {
      const picked = str(fd, "specimen");
      const specimen: Specimen = (SPECIMENS as readonly string[]).includes(picked)
        ? (picked as Specimen)
        : templateFor(order.testName).specimen;

      const user = await getCurrentUser();
      const now = new Date();

      await db.insert(labSample)
                .values({
                  labOrderId,
                  sampleNo: sampleNo((await nextSampleSerial()), now),
                  specimen,
                  collectedAt: now,
                  collectedBy: user?.id ?? null,
                });
    }
  }

  const to = backTo(fd, "/lab");
  revalidatePath("/lab");
  revalidatePath("/lab/results");
  await flash("Sample collected.");
  redirect(to);
}

/**
 * Result entry. The values are the only thing that comes off the form — the
 * analyte names, units, reference ranges and the abnormality flag are all taken
 * from the template and derived here, server-side, so what is stored against
 * the order is exactly what the printed report will later show.
 *
 * Entered once. A panel that already has results is not overwritten.
 */
export async function enterResults(fd: FormData) {
  await authorize(["lab"]);
  const labOrderId = num(fd, "labOrderId");
  const order = await db.select().from(labOrder).where(eq(labOrder.id, labOrderId)).then(first);
  if (!order) redirect("/lab/results");

  const sample = await db
      .select({ id: labSample.id })
      .from(labSample)
      .where(eq(labSample.labOrderId, labOrderId)).then(first);

  const already = await db
      .select({ id: labResult.id })
      .from(labResult)
      .where(eq(labResult.labOrderId, labOrderId)).then(first);

  if (sample && !already) {
    // Several reference intervals differ by sex — haemoglobin, creatinine, HDL.
    // The flag is derived against the range that applies to this patient.
    const enc = await db.select().from(encounter).where(eq(encounter.id, order.encounterId)).then(first);
    const subject = enc
      ? (await db.select({ sex: patient.sex }).from(patient).where(eq(patient.id, enc.patientId)).then(first))
      : undefined;
    const sex = subject?.sex ?? "M";

    const analytes = templateFor(order.testName).analytes;
    const user = await getCurrentUser();
    const now = new Date();

    const rows = analytes
      .map((a, i) => ({ a, value: str(fd, `v_${i}`) }))
      .filter((r) => r.value !== "")
      .map(({ a, value }) => ({
        labOrderId,
        analyte: a.name,
        value,
        unit: a.kind === "numeric" ? (a.unit ?? null) : null,
        refRange: refText(a, sex),
        flag: deriveFlag(a, value, sex),
        enteredAt: now,
        enteredBy: user?.id ?? null,
      }));

    if (rows.length) await db.insert(labResult).values(rows);
  }

  revalidatePath("/lab/results");
  revalidatePath(`/lab/results/${labOrderId}`);
  await flash("Results saved. The report now awaits pathologist release.");
  redirect(`/lab/results/${labOrderId}`);
}

/**
 * Validation — the gate on printing. Until a pathologist releases it, a result
 * exists only inside the laboratory: `/print/lab-report/[id]` refuses to render
 * an order with no validation stamp on its rows.
 *
 * Stamps only the rows that carry no stamp yet, so releasing twice cannot
 * rewrite who released it or when.
 */
export async function releaseLabReport(fd: FormData) {
  await authorize(["lab"]);
  const labOrderId = num(fd, "labOrderId");

  const entered = await db
      .select({ id: labResult.id })
      .from(labResult)
      .where(eq(labResult.labOrderId, labOrderId));

  if (entered.length > 0) {
    const user = await getCurrentUser();
    await db.update(labResult)
            .set({ validatedAt: new Date(), validatedBy: user?.id ?? null })
            .where(and(eq(labResult.labOrderId, labOrderId), isNull(labResult.validatedAt)));
  }

  revalidatePath("/lab/results");
  revalidatePath("/lab/reports");
  revalidatePath(`/lab/results/${labOrderId}`);
  await flash("Lab report released.");
  redirect(`/print/lab-report/${labOrderId}`);
}

/* ══ Radiology ════════════════════════════════════════════════════════════ */

const RADIOLOGY_ORDER = Object.keys(RADIOLOGY_STATUS) as RadiologyStage[];

/** The new status, but only where it lies strictly ahead of the current one. */
function advance(current: string, to: RadiologyStage): RadiologyStage | null {
  return RADIOLOGY_ORDER.indexOf(to) > RADIOLOGY_ORDER.indexOf(current as RadiologyStage)
    ? to
    : null;
}

/**
 * Raise a study against an open encounter.
 *
 * The consultation screen raises laboratory investigations; imaging is raised
 * here, at the radiology desk, against any encounter that is still open. Name,
 * modality and rate are copied off the service master at the moment of
 * ordering, so a later price revision never rewrites an order already raised.
 */
export async function raiseRadiologyOrder(fd: FormData) {
  await authorize(["radiology"]);
  const encounterId = num(fd, "encounterId");
  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  const svc = await db.select().from(service).where(eq(service.id, num(fd, "serviceId"))).then(first);

  // A closed encounter has been billed — nothing further may be ordered on it.
  if (enc && !enc.endedAt && svc) {
    await db.insert(radiologyOrder)
            .values({
              encounterId,
              studyName: svc.name,
              modality: inferModality(svc.name),
              rate: svc.rate,
              clinicalHistory: str(fd, "clinicalHistory") || null,
              orderedAt: new Date(),
              status: "ordered",
            });
  }

  revalidatePath("/radiology");
  await flash("Imaging study ordered.");
  redirect("/radiology");
}

/** The study has been acquired. Ordered → performed, and no further. */
export async function markStudyPerformed(fd: FormData) {
  await authorize(["radiology"]);
  const orderId = num(fd, "orderId");
  const order = await db.select().from(radiologyOrder).where(eq(radiologyOrder.id, orderId)).then(first);

  if (order && advance(order.status, "performed")) {
    await db.update(radiologyOrder)
            .set({ status: "performed", performedAt: new Date() })
            .where(eq(radiologyOrder.id, orderId));
  }

  const to = backTo(fd, "/radiology");
  revalidatePath("/radiology");
  await flash("Study marked as performed.");
  redirect(to);
}

/**
 * The radiologist's report. Written once against a study that has actually been
 * performed, and it is that write which moves the study to reported — so a
 * study can never read as reported with nothing to print.
 */
export async function saveRadiologyReport(fd: FormData) {
  await authorize(["radiology"]);
  const orderId = num(fd, "orderId");
  const order = await db.select().from(radiologyOrder).where(eq(radiologyOrder.id, orderId)).then(first);
  if (!order) redirect("/radiology");

  const existing = await db
      .select({ id: radiologyReport.id })
      .from(radiologyReport)
      .where(eq(radiologyReport.radiologyOrderId, orderId)).then(first);

  const findings = str(fd, "findings");
  const impression = str(fd, "impression");

  if (!existing && findings && impression && advance(order.status, "reported")) {
    const reportedBy = num(fd, "reportedBy");
    await db.insert(radiologyReport)
            .values({
              radiologyOrderId: orderId,
              technique: str(fd, "technique") || null,
              findings,
              impression,
              reportedAt: new Date(),
              reportedBy: Number.isInteger(reportedBy) && reportedBy > 0 ? reportedBy : null,
            });

    await db.update(radiologyOrder)
            .set({ status: "reported" })
            .where(eq(radiologyOrder.id, orderId));
  }

  revalidatePath("/radiology");
  revalidatePath("/radiology/reports");
  await flash("Radiology report signed.");
  redirect(`/print/radiology-report/${orderId}`);
}
