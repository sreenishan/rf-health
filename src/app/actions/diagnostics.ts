"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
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
import { authorize } from "@/lib/auth";
import { lockUnbilledEncounter } from "@/lib/billing";
import { SPECIMENS } from "@/lib/constants";
import {
  checkEntry,
  deriveFlag,
  refText,
  sampleNo,
  templateFor,
  type Specimen,
} from "@/app/(app)/lab/_lib/analytes";
import { nextSampleSerial } from "@/app/(app)/lab/_lib/queries";
import { reportingConsultants } from "@/app/(app)/radiology/_lib/queries";
import { inferModality, type RadiologyStage } from "@/app/(app)/radiology/_lib/studies";
import { flash } from "@/lib/flash";

/**
 * Every mutation the laboratory and radiology desks make.
 *
 * Forward-only, without exception. A sample is collected once, a result is
 * entered once, a report is released once, a study is performed then reported.
 * Nothing here updates a value that already exists, and every status write is
 * guarded so a stale tab or a double submit cannot drag a record backwards.
 *
 * Postgres runs READ COMMITTED: a check made by one statement can be stale by
 * the next. So each "once" is decided by a write whose WHERE states what must
 * still be true, inside the transaction that does the work, and the success
 * message is shown only when that write actually happened.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const num = (fd: FormData, key: string) => Number(fd.get(key));
const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const isId = (n: number) => Number.isInteger(n) && n > 0;

/**
 * Internal navigation target, defaulting safely if the field is absent. Only a
 * same-site path is accepted: "//host" and "/\host" are read by browsers as
 * another site, and a tab or newline inside the value is stripped by the URL
 * parser, which can turn "/<tab>/host" into "//host".
 */
function backTo(fd: FormData, fallback: string): string {
  const to = str(fd, "returnTo");
  return /^\/(?![/\\])[^\\\x00-\x20\x7f]*$/.test(to) ? to : fallback;
}

/* ══ Laboratory ═══════════════════════════════════════════════════════════ */

/**
 * Take the order's row for the rest of this transaction. lab_order has no
 * status column to move, so the claim is a write that changes nothing: it makes
 * a second collection or result entry for the same order wait until this one
 * commits, and the checks that follow it (fresh statements) then see what the
 * first one wrote. Returns the order, or undefined if there is none.
 */
async function claimLabOrder(tx: Tx, labOrderId: number) {
  return await tx
      .update(labOrder)
      .set({ testName: sql`${labOrder.testName}` })
      .where(eq(labOrder.id, labOrderId))
      .returning().then(first);
}

/**
 * §Sample collection. Records what was drawn, the sticker number that goes on
 * the tube, and who drew it. An order that already has a sample is left exactly
 * as it is — the tube is not re-labelled.
 *
 * The sticker serial is the new row's own id, drawn from the table's sequence
 * inside the same transaction, so two collections can never share a number.
 */
export async function collectSample(fd: FormData) {
  const user = await authorize(["lab"]);
  const labOrderId = num(fd, "labOrderId");
  const to = backTo(fd, "/lab");

  const collected = isId(labOrderId) && await db.transaction(async (tx) => {
      const order = await claimLabOrder(tx, labOrderId);
      if (!order) return false;

      const existing = await tx
            .select({ id: labSample.id })
            .from(labSample)
            .where(eq(labSample.labOrderId, labOrderId)).then(first);
      if (existing) return false;

      const picked = str(fd, "specimen");
      const specimen: Specimen = (SPECIMENS as readonly string[]).includes(picked)
        ? (picked as Specimen)
        : templateFor(order.testName).specimen;

      const now = new Date();
      const serial = await nextSampleSerial(tx, now);

      await tx.insert(labSample)
                .values({
                  id: serial,
                  labOrderId,
                  sampleNo: sampleNo(serial, now),
                  specimen,
                  collectedAt: now,
                  collectedBy: user.id,
                });
      return true;
    });

  revalidatePath("/lab");
  revalidatePath("/lab/results");
  if (collected) await flash("Sample collected.");
  else await flash("Already recorded. This order's sample was collected earlier.", "info");
  redirect(to);
}

/**
 * Result entry. The values are the only thing that comes off the form — the
 * analyte names, units, reference ranges and the abnormality flag are all taken
 * from the template and derived here, server-side, so what is stored against
 * the order is exactly what the printed report will later show.
 *
 * Nothing is defaulted (owner rule: nothing clinical is pre-filled or
 * inferred). `checkEntry` refuses the whole entry, writing no row, when a
 * choice analyte is missing or not one of its listed options, or a numeric
 * analyte is missing or not a number; the form opens with every choice on an
 * empty "Select…" and every number blank, so only what the bench user chose or
 * typed can arrive here.
 *
 * Entered once. A panel that already has results is not overwritten, and two
 * submissions of the same panel cannot both land: the order is claimed first.
 */
export async function enterResults(fd: FormData) {
  const user = await authorize(["lab"]);
  const labOrderId = num(fd, "labOrderId");
  if (!isId(labOrderId)) redirect("/lab/results");

  type Outcome =
    | { kind: "missing" }
    | { kind: "no-sample" }
    | { kind: "already" }
    | { kind: "refused"; error: string }
    | { kind: "saved" };

  const outcome = await db.transaction(async (tx): Promise<Outcome> => {
      const order = await claimLabOrder(tx, labOrderId);
      if (!order) return { kind: "missing" };

      const sample = await tx
          .select({ id: labSample.id })
          .from(labSample)
          .where(eq(labSample.labOrderId, labOrderId)).then(first);
      if (!sample) return { kind: "no-sample" };

      const already = await tx
          .select({ id: labResult.id })
          .from(labResult)
          .where(eq(labResult.labOrderId, labOrderId)).then(first);
      if (already) return { kind: "already" };

      // Every value checked before any is written: one bad value stores none.
      const checked = checkEntry(templateFor(order.testName).analytes, (i) => str(fd, `v_${i}`));
      if (!checked.ok) return { kind: "refused", error: checked.error };

      // Several reference intervals differ by sex — haemoglobin, creatinine, HDL.
      // The flag is derived against the range that applies to this patient.
      const enc = await tx.select().from(encounter).where(eq(encounter.id, order.encounterId)).then(first);
      const subject = enc
        ? (await tx.select({ sex: patient.sex }).from(patient).where(eq(patient.id, enc.patientId)).then(first))
        : undefined;
      const sex = subject?.sex ?? "M";

      const now = new Date();
      const rows = checked.values.map(({ analyte: a, value }) => ({
          labOrderId,
          analyte: a.name,
          value,
          unit: a.kind === "numeric" ? (a.unit ?? null) : null,
          refRange: refText(a, sex),
          flag: deriveFlag(a, value, sex),
          enteredAt: now,
          enteredBy: user.id,
        }));

      await tx.insert(labResult).values(rows);
      return { kind: "saved" };
    });

  if (outcome.kind === "missing") redirect("/lab/results");

  revalidatePath("/lab/results");
  revalidatePath(`/lab/results/${labOrderId}`);
  if (outcome.kind === "saved") {
    await flash("Results saved. The report now awaits pathologist release.");
  } else if (outcome.kind === "already") {
    await flash("Already recorded. Results for this order were entered earlier.", "info");
  } else if (outcome.kind === "no-sample") {
    await flash("Collect the sample before entering results.", "info");
  } else {
    await flash(outcome.error, "error");
  }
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
  const user = await authorize(["lab"]);
  const labOrderId = num(fd, "labOrderId");
  if (!isId(labOrderId)) redirect("/lab/results");

  const stamped = (await db
      .update(labResult)
      .set({ validatedAt: new Date(), validatedBy: user.id })
      .where(and(eq(labResult.labOrderId, labOrderId), isNull(labResult.validatedAt)))).rowCount ?? 0;

  revalidatePath("/lab/results");
  revalidatePath("/lab/reports");
  revalidatePath(`/lab/results/${labOrderId}`);

  if (stamped > 0) {
    await flash("Lab report released.");
    redirect(`/print/lab-report/${labOrderId}`);
  }

  const released = await db
      .select({ id: labResult.id })
      .from(labResult)
      .where(and(eq(labResult.labOrderId, labOrderId), isNotNull(labResult.validatedAt))).then(first);
  if (released) {
    await flash("Already recorded. This report was released earlier.", "info");
    redirect(`/print/lab-report/${labOrderId}`);
  }
  await flash("There are no results to release yet.", "info");
  redirect(`/lab/results/${labOrderId}`);
}

/* ══ Radiology ════════════════════════════════════════════════════════════ */

const ORDERED = "ordered" satisfies RadiologyStage;
const PERFORMED = "performed" satisfies RadiologyStage;
const REPORTED = "reported" satisfies RadiologyStage;

/**
 * Raise a study against an open encounter.
 *
 * The radiology desk's own way to raise a study, against any encounter that is
 * still open (consultants order imaging through `addLabOrder`). Name,
 * modality and rate are copied off the service master at the moment of
 * ordering, so a later price revision never rewrites an order already raised.
 */
export async function raiseRadiologyOrder(fd: FormData) {
  await authorize(["radiology"]);
  const encounterId = num(fd, "encounterId");
  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  const svc = await db.select().from(service).where(eq(service.id, num(fd, "serviceId"))).then(first);

  // A closed encounter has been billed: nothing further may be ordered on it.
  // The order is a charge, so it takes the same encounter lock as posting and
  // the final bill: it either lands before the bill closes or is refused.
  const placed =
    !!enc &&
    !enc.endedAt &&
    !!svc &&
    (await db.transaction(async (tx) => {
      if (!(await lockUnbilledEncounter(tx, encounterId))) return false;
      await tx.insert(radiologyOrder)
              .values({
                encounterId,
                studyName: svc.name,
                modality: inferModality(svc.name),
                rate: svc.rate,
                clinicalHistory: str(fd, "clinicalHistory") || null,
                orderedAt: new Date(),
                status: ORDERED,
              });
      return true;
    }));

  revalidatePath("/radiology");
  if (placed) await flash("Imaging study ordered.");
  else await flash("No study was ordered: this visit is closed, or the study was not found.", "error");
  redirect("/radiology");
}

/** The study has been acquired. Ordered → performed, and no further. */
export async function markStudyPerformed(fd: FormData) {
  await authorize(["radiology"]);
  const orderId = num(fd, "orderId");
  const to = backTo(fd, "/radiology");

  const moved = isId(orderId)
    ? ((await db
        .update(radiologyOrder)
        .set({ status: PERFORMED, performedAt: new Date() })
        .where(and(eq(radiologyOrder.id, orderId), eq(radiologyOrder.status, ORDERED)))).rowCount ?? 0)
    : 0;

  revalidatePath("/radiology");
  if (moved > 0) await flash("Study marked as performed.");
  else await flash("Already recorded. This study was marked performed earlier.", "info");
  redirect(to);
}

/** Thrown inside a transaction to roll it back without it being an error. */
class RolledBack extends Error {}

/**
 * The radiologist's report. Written once against a study that has actually been
 * performed, and it is that write which moves the study to reported — so a
 * study can never read as reported with nothing to print.
 *
 * The status move performed → reported is made first, conditional on the study
 * still being performed; only the submission that wins it writes a report, and
 * the two land together or not at all.
 *
 * Who signs. `radiology_report.reported_by` names a consultant and there is no
 * column for the login that pressed Sign, so the name on the report is checked
 * against the session: a login linked to a consultant signs in its own name
 * only. A login with no consultant link (the radiology desk transcribing a
 * dictated report) and the administrator choose the reporting radiologist, who
 * must be one of the radiologists the form offers.
 */
export async function saveRadiologyReport(fd: FormData) {
  const user = await authorize(["radiology"]);
  const orderId = num(fd, "orderId");
  if (!isId(orderId)) redirect("/radiology");
  const back = `/radiology/report/${orderId}`;

  const findings = str(fd, "findings");
  const impression = str(fd, "impression");
  if (!findings || !impression) {
    await flash("Write the findings and the impression before signing.", "error");
    redirect(back);
  }

  const chosen = num(fd, "reportedBy");
  let reportedBy: number;
  if (user.role !== "admin" && user.consultantId) {
    if (isId(chosen) && chosen !== user.consultantId) {
      await flash("You can sign a report only in your own name.", "error");
      redirect(back);
    }
    reportedBy = user.consultantId;
  } else {
    const radiologists = await reportingConsultants();
    if (!radiologists.some((c) => c.id === chosen)) {
      await flash("Choose the reporting radiologist.", "error");
      redirect(back);
    }
    reportedBy = chosen;
  }

  let signed = false;
  try {
    signed = await db.transaction(async (tx) => {
        const claimed = await tx
              .update(radiologyOrder)
              .set({ status: REPORTED })
              .where(and(eq(radiologyOrder.id, orderId), eq(radiologyOrder.status, PERFORMED)))
              .returning({ id: radiologyOrder.id }).then(first);
        if (!claimed) return false;

        const existing = await tx
              .select({ id: radiologyReport.id })
              .from(radiologyReport)
              .where(eq(radiologyReport.radiologyOrderId, orderId)).then(first);
        if (existing) throw new RolledBack();

        await tx.insert(radiologyReport)
                .values({
                  radiologyOrderId: orderId,
                  technique: str(fd, "technique") || null,
                  findings,
                  impression,
                  reportedAt: new Date(),
                  reportedBy,
                });
        return true;
      });
  } catch (e) {
    if (!(e instanceof RolledBack)) throw e;
  }

  revalidatePath("/radiology");
  revalidatePath("/radiology/reports");
  revalidatePath(back);

  if (signed) {
    await flash("Radiology report signed.");
    redirect(`/print/radiology-report/${orderId}`);
  }

  const order = await db
      .select({ status: radiologyOrder.status })
      .from(radiologyOrder)
      .where(eq(radiologyOrder.id, orderId)).then(first);
  if (!order) redirect("/radiology");
  if (order.status === ORDERED) {
    await flash("Mark the study performed before writing its report.", "error");
    redirect(back);
  }
  await flash("Already recorded. This study was reported earlier.", "info");
  redirect(`/print/radiology-report/${orderId}`);
}
