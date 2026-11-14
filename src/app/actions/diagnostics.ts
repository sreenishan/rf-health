"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  db,
  auditLog,
  encounter,
  labOrder,
  labResult,
  labResultRevision,
  labSample,
  patient,
  radiologyAddendum,
  radiologyOrder,
  radiologyReport,
  service, first, one,
  type AppUser } from "@/lib/db";
import { authorize } from "@/lib/auth";
import type { Change } from "@/lib/audit";
import { lockUnbilledEncounter } from "@/lib/billing";
import { SPECIMENS } from "@/lib/constants";
import {
  AFTER_RELEASE,
  BEFORE_RELEASE,
  addendumInputRefusal,
  addendumRefusal,
  alreadyApplied,
  basisOf,
  correctionInputRefusal,
  labRevisionRefusal,
  planLabRevision,
  type RevisionStage,
} from "@/lib/result-corrections";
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
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";

/**
 * Every mutation the laboratory and radiology desks make.
 *
 * Forward-only, with the two owner-approved exceptions of GAP-008 (see
 * docs/CONVENTIONS.md and @/lib/result-corrections): a lab value may be
 * corrected before release or amended after it, with a reason and its history
 * kept, and a signed radiology report may be given a signed addendum. Apart
 * from those, a sample is collected once, a result is entered once, a report
 * is released once, a study is performed then reported. Nothing else updates a
 * value that already exists, and every status write is guarded so a stale tab
 * or a double submit cannot drag a record backwards.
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
 * The order's row, locked for the rest of this transaction (SELECT ... FOR
 * UPDATE): a release, a correction or an amendment of the same order waits
 * here until the one before it commits, and the reads that follow see what it
 * wrote. It conflicts with claimLabOrder's lock too.
 */
async function lockLabOrder(tx: Tx, labOrderId: number) {
  return await tx.select().from(labOrder).where(eq(labOrder.id, labOrderId)).for("update").then(first);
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
  const user = await authorize(["lab"], "collectSample");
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
  const user = await authorize(["lab"], "enterResults");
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
    await flash("Results saved. The report now awaits release by the laboratory.");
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
 *
 * The form posts `basis`, how many corrections the order had when the page
 * was drawn (GAP-008). A release from a page drawn before a correction (or a
 * post with no basis) stamps nothing: the values on that page are not the ones
 * that would be released, so the pathologist reviews them and releases again.
 */
export async function releaseLabReport(fd: FormData) {
  const user = await authorize(["lab"], "releaseLabReport");
  const labOrderId = num(fd, "labOrderId");
  if (!isId(labOrderId)) redirect("/lab/results");
  const basis = basisOf(str(fd, "basis"));

  // Under the order's lock, as a correction takes it: a correction and the
  // release of the same order land one after the other, never interleaved,
  // and the count of corrections read here is the one the release goes with.
  const outcome = await db.transaction(async (tx): Promise<"stamped" | "stale" | "none"> => {
      await lockLabOrder(tx, labOrderId);
      const unstamped = await tx
          .select({ id: labResult.id })
          .from(labResult)
          .where(and(eq(labResult.labOrderId, labOrderId), isNull(labResult.validatedAt)))
          .limit(1)
          .then(first);
      if (!unstamped) return "none";
      const [{ n: revisions }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(labResultRevision)
          .where(eq(labResultRevision.labOrderId, labOrderId));
      if (basis !== Number(revisions)) return "stale";
      const stamped = (await tx
          .update(labResult)
          .set({ validatedAt: new Date(), validatedBy: user.id })
          .where(and(eq(labResult.labOrderId, labOrderId), isNull(labResult.validatedAt)))).rowCount ?? 0;
      return stamped > 0 ? "stamped" : "none";
    });

  revalidatePath("/lab/results");
  revalidatePath("/lab/reports");
  revalidatePath(`/lab/results/${labOrderId}`);

  if (outcome === "stale") {
    await flash(
      "Not released. The results were corrected after this page was opened: review them and release again.",
      "error"
    );
    redirect(`/lab/results/${labOrderId}`);
  }
  if (outcome === "stamped") {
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

/* ══ Lab corrections and amendments (GAP-008) ═════════════════════════════ */

/** Thrown inside a transaction to roll it back, carrying the sentence to show. */
class Refused extends Error {
  constructor(
    message: string,
    readonly tone: "error" | "info" = "error"
  ) {
    super(message);
  }
}

/**
 * A lab value changed, before release (a correction) or after (an amendment).
 * The form posts the order, `c_<i>` for each analyte whose value changes
 * (blank: leave it), a reason from LAB_CORRECTION_REASONS, an optional note,
 * and `basis`: how many changes the order had when the form was drawn.
 *
 * In one transaction, with the order's row locked first (FOR UPDATE): the
 * order's state is read (entered? released?) and must allow this kind of
 * change; the basis must still hold (a second press of a form already saved is
 * "Already recorded", any other out-of-date form is refused); the values pass
 * the rules of first entry (`planLabRevision`: no defaults, choices from their
 * list, numbers that are numbers, at least one real change). Each change
 * updates the result row conditionally (still the value read, still released
 * or still not), with the flag recomputed for the new value, and writes its
 * `lab_result_revision` row; an amendment also sets the order's amended
 * marker. The audit row is written in the same transaction. Nothing is
 * deleted.
 */
async function reviseLabResult(user: AppUser, fd: FormData, stage: RevisionStage) {
  const labOrderId = num(fd, "labOrderId");
  if (!isId(labOrderId)) redirect("/lab/results");
  const back = `/lab/results/${labOrderId}`;

  const reason = str(fd, "reason");
  const note = str(fd, "note").replace(/\s+/g, " ");
  const inputRefusal = correctionInputRefusal(reason, note);
  if (inputRefusal) {
    await flash(inputRefusal, "error");
    redirect(back);
  }
  const basis = basisOf(str(fd, "basis"));
  const newValueOf = (i: number) => str(fd, `c_${i}`);
  const amending = stage === AFTER_RELEASE;

  let changed: number;
  try {
    changed = await db.transaction(async (tx) => {
      const order = await lockLabOrder(tx, labOrderId);
      if (!order) throw new Refused("Nothing was saved. This order could not be found.");

      const rows = await tx
          .select()
          .from(labResult)
          .where(eq(labResult.labOrderId, labOrderId))
          .orderBy(asc(labResult.id));
      const refusal = labRevisionRefusal(stage, {
        entered: rows.length > 0,
        released: rows.some((r) => r.validatedAt),
      });
      if (refusal) throw new Refused(refusal);

      const analytes = templateFor(order.testName).analytes;
      const stored = new Map(rows.map((r) => [r.analyte, { resultId: r.id, value: r.value, flag: r.flag }]));

      const [{ n: revisions }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(labResultRevision)
          .where(eq(labResultRevision.labOrderId, labOrderId));
      if (basis !== Number(revisions)) {
        if (alreadyApplied(analytes, stored, newValueOf)) {
          throw new Refused(`Already recorded. This ${amending ? "amendment" : "correction"} was saved earlier.`, "info");
        }
        throw new Refused("Nothing was saved. This result was changed while the form was open: look at it again.");
      }

      // The flag is derived against the range for this patient's sex, as at entry.
      const enc = await tx
          .select({ patientId: encounter.patientId })
          .from(encounter)
          .where(eq(encounter.id, order.encounterId))
          .then(first);
      const subject = enc
        ? await tx.select({ sex: patient.sex }).from(patient).where(eq(patient.id, enc.patientId)).then(first)
        : undefined;
      const sex = subject?.sex ?? "M";

      const plan = planLabRevision(analytes, stored, newValueOf, sex);
      if (!plan.ok) throw new Refused(plan.error);

      // The report's release stamp, as on its rows (read under the lock). A row
      // an amendment adds is released under that stamp, so who released the
      // report and when stay the pathologist's; who amended it and when are on
      // the revision row and the order's amended marker.
      const release = rows.find((r) => r.validatedAt);

      const now = new Date();
      const audit: Change[] = [];
      for (const c of plan.changes) {
        const unit = c.analyte.kind === "numeric" && c.analyte.unit ? ` ${c.analyte.unit}` : "";
        let resultId = c.resultId;
        if (resultId === null) {
          // An optional text left blank at entry, given now. After release it
          // carries the report's release stamp, so its validated_at is earlier
          // than its entered_at by design (scripts/test-data-check.mjs leaves a
          // row with an after_release revision out of its stage-chain check).
          resultId = (
            await tx
              .insert(labResult)
              .values({
                labOrderId,
                analyte: c.analyte.name,
                value: c.newValue,
                unit: null,
                refRange: refText(c.analyte, sex),
                flag: c.newFlag,
                enteredAt: now,
                enteredBy: user.id,
                validatedAt: amending ? (release?.validatedAt ?? null) : null,
                validatedBy: amending ? (release?.validatedBy ?? null) : null,
              })
              .returning({ id: labResult.id })
              .then(one)
          ).id;
        } else {
          const updated = await tx
              .update(labResult)
              .set({ value: c.newValue, flag: c.newFlag })
              .where(
                and(
                  eq(labResult.id, resultId),
                  eq(labResult.value, c.oldValue ?? ""),
                  amending ? isNotNull(labResult.validatedAt) : isNull(labResult.validatedAt)
                )
              )
              .returning({ id: labResult.id });
          if (updated.length !== 1) {
            throw new Refused("Nothing was saved. This result changed while it was being saved: look at it again.");
          }
        }
        await tx.insert(labResultRevision).values({
          labOrderId,
          labResultId: resultId,
          analyte: c.analyte.name,
          stage,
          oldValue: c.oldValue,
          newValue: c.newValue,
          oldFlag: c.oldFlag,
          newFlag: c.newFlag,
          reason,
          note: note || null,
          revisedBy: user.id,
          revisedAt: now,
        });
        audit.push({
          field: c.analyte.name,
          from: c.oldValue === null ? null : `${c.oldValue}${unit}`,
          to: `${c.newValue}${unit}`,
        });
      }

      if (amending) {
        await tx.update(labOrder).set({ amendedAt: now, amendedBy: user.id }).where(eq(labOrder.id, labOrderId));
      }

      // Written here rather than through recordAudit() so the audit row is part
      // of this transaction; it matches what recordAudit() writes.
      const n = plan.changes.length;
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "lab_order",
        entityId: labOrderId,
        patientId: enc?.patientId ?? null,
        action: amending ? "amended" : "corrected",
        summary: amending
          ? `${order.testName}: released result amended (${n} value${n === 1 ? "" : "s"})`
          : `${order.testName}: ${n} value${n === 1 ? "" : "s"} corrected before release`,
        changes: audit,
        reason: note ? `${reason}. ${note}` : reason,
      });
      return n;
    });
  } catch (e) {
    if (e instanceof Refused) {
      revalidatePath(back);
      await flash(e.message, e.tone);
      redirect(back);
    }
    throw e;
  }

  revalidatePath("/lab/results");
  revalidatePath("/lab/reports");
  revalidatePath(back);
  const values = `${changed} value${changed === 1 ? "" : "s"}`;
  await flash(
    amending
      ? `Result amended (${values}). The report now reads Amended with the original value, and the ordering doctor is alerted.`
      : `Correction saved (${values}). The report still awaits release.`
  );
  redirect(back);
}

/**
 * Correct an entered value before the report is released (GAP-008). Refused
 * once the report is released: a released value is amended instead.
 */
export async function correctLabResult(fd: FormData) {
  const user = await authorize(["lab"], "correctLabResult");
  await reviseLabResult(user, fd, BEFORE_RELEASE);
}

/**
 * Amend a released value (GAP-008): the report then reads Amended, with the
 * value in force and the value first released, and the ordering doctor is
 * alerted. Refused before release: an unreleased value is corrected instead.
 */
export async function amendLabResult(fd: FormData) {
  const user = await authorize(["lab"], "amendLabResult");
  await reviseLabResult(user, fd, AFTER_RELEASE);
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
 * The same form sent twice raises one study (@/lib/submission).
 */
export async function raiseRadiologyOrder(fd: FormData) {
  const user = await authorize(["radiology"], "raiseRadiologyOrder");
  const encounterId = num(fd, "encounterId");
  const sent = submissionOf(fd, "raiseRadiologyOrder", user.id);
  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  const svc = await db.select().from(service).where(eq(service.id, num(fd, "serviceId"))).then(first);

  // A closed encounter has been billed: nothing further may be ordered on it.
  // The order is a charge, so it takes the same encounter lock as posting and
  // the final bill: it either lands before the bill closes or is refused.
  const placed =
    !!enc &&
    !enc.endedAt &&
    !!svc &&
    (await sentOnce("/radiology", () => db.transaction(async (tx) => {
      if (!(await lockUnbilledEncounter(tx, encounterId))) return false;
      await claimSubmission(tx, sent);
      await tx.insert(radiologyOrder)
              .values({
                encounterId,
                studyName: svc.name,
                modality: inferModality(svc.name),
                rate: svc.rate,
                clinicalHistory: str(fd, "clinicalHistory") || null,
                orderedAt: new Date(),
                status: ORDERED,
                // ordered_by stays null (0018): the radiology desk is not the ordering doctor, so the
                // worklist names the visit's consultant as of this time instead.
              });
      return true;
    })));

  revalidatePath("/radiology");
  if (placed) await flash("Imaging study ordered.");
  else await flash("No study was ordered: this visit is closed, or the study was not found.", "error");
  redirect("/radiology");
}

/** The study has been acquired. Ordered → performed, and no further. */
export async function markStudyPerformed(fd: FormData) {
  await authorize(["radiology"], "markStudyPerformed");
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
 * Whose name a report or an addendum is signed in. `radiology_report` and
 * `radiology_addendum` name a consultant, so the name chosen is checked
 * against the session: a login linked to a consultant signs in its own name
 * only. A login with no consultant link (the radiology desk transcribing a
 * dictated report) chooses the radiologist, who must be one of the
 * radiologists the form offers (the administrator signs nothing: it is refused
 * these actions, D-09). Returns the consultant's id, or the sentence to show.
 */
async function signingRadiologist(
  user: AppUser,
  chosen: number,
  say: { notOwn: string; choose: string }
): Promise<{ id: number } | { error: string }> {
  if (user.consultantId) {
    if (isId(chosen) && chosen !== user.consultantId) return { error: say.notOwn };
    return { id: user.consultantId };
  }
  const radiologists = await reportingConsultants();
  if (!radiologists.some((c) => c.id === chosen)) return { error: say.choose };
  return { id: chosen };
}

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
 * dictated report) chooses the reporting radiologist, who must be one of the
 * radiologists the form offers.
 */
export async function saveRadiologyReport(fd: FormData) {
  const user = await authorize(["radiology"], "saveRadiologyReport");
  const orderId = num(fd, "orderId");
  if (!isId(orderId)) redirect("/radiology");
  const back = `/radiology/report/${orderId}`;

  const findings = str(fd, "findings");
  const impression = str(fd, "impression");
  if (!findings || !impression) {
    await flash("Write the findings and the impression before signing.", "error");
    redirect(back);
  }

  const signer = await signingRadiologist(user, num(fd, "reportedBy"), {
    notOwn: "You can sign a report only in your own name.",
    choose: "Choose the reporting radiologist.",
  });
  if ("error" in signer) {
    await flash(signer.error, "error");
    redirect(back);
  }
  const reportedBy = signer.id;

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

/**
 * A signed, dated addendum to a signed report (GAP-008, an owner-approved
 * exception to forward-only). The report's text never changes: the addendum
 * is a new `radiology_addendum` row, shown beneath the original on the
 * radiology screens, the doctor's views, the patient record and the print,
 * with its reason, the radiologist who signed it and when; the doctor is
 * alerted. Signed as the report is (`signingRadiologist`).
 *
 * The form posts the study, a reason from ADDENDUM_REASONS, the text, the
 * signing radiologist and `basis`: how many addenda the report had when the
 * form was drawn. In one transaction, with the study's row locked first (FOR
 * UPDATE): the study must carry a signed report, and the basis must still
 * hold, so a double submission writes one addendum (the second press of the
 * same text is "Already recorded"). The audit row is written in the same
 * transaction.
 */
export async function addRadiologyAddendum(fd: FormData) {
  const user = await authorize(["radiology"], "addRadiologyAddendum");
  const orderId = num(fd, "orderId");
  if (!isId(orderId)) redirect("/radiology");
  const back = `/radiology/report/${orderId}`;

  const reason = str(fd, "reason");
  // Line breaks are kept: an addendum is prose, like the findings.
  const text = str(fd, "text");
  const refused = addendumInputRefusal(reason, text);
  if (refused) {
    await flash(refused, "error");
    redirect(back);
  }
  const signer = await signingRadiologist(user, num(fd, "signedBy"), {
    notOwn: "No addendum was added. You can sign an addendum only in your own name.",
    choose: "No addendum was added. Choose the radiologist signing the addendum.",
  });
  if ("error" in signer) {
    await flash(signer.error, "error");
    redirect(back);
  }
  const basis = basisOf(str(fd, "basis"));

  try {
    await db.transaction(async (tx) => {
      const order = await tx
          .select({ id: radiologyOrder.id, status: radiologyOrder.status, studyName: radiologyOrder.studyName, encounterId: radiologyOrder.encounterId })
          .from(radiologyOrder)
          .where(eq(radiologyOrder.id, orderId))
          .for("update")
          .then(first);
      if (!order) throw new Refused("No addendum was added. This study could not be found.");

      const report = await tx
          .select({ id: radiologyReport.id })
          .from(radiologyReport)
          .where(eq(radiologyReport.radiologyOrderId, orderId))
          .then(first);
      const refusal = addendumRefusal({ status: order.status, reported: !!report });
      if (refusal || !report) throw new Refused(refusal ?? "No addendum was added. This study has no signed report yet.");

      const prior = await tx
          .select({ reason: radiologyAddendum.reason, text: radiologyAddendum.text })
          .from(radiologyAddendum)
          .where(eq(radiologyAddendum.radiologyOrderId, orderId))
          .orderBy(asc(radiologyAddendum.signedAt), asc(radiologyAddendum.id));
      if (basis !== prior.length) {
        const last = prior.at(-1);
        if (last && last.reason === reason && last.text === text) {
          throw new Refused("Already recorded. This addendum was signed earlier.", "info");
        }
        throw new Refused("No addendum was added. Another addendum was added to this report while you were writing: read it, then add yours.");
      }

      const enc = await tx
          .select({ patientId: encounter.patientId })
          .from(encounter)
          .where(eq(encounter.id, order.encounterId))
          .then(first);
      const now = new Date();
      await tx.insert(radiologyAddendum).values({
        radiologyOrderId: orderId,
        radiologyReportId: report.id,
        reason,
        text,
        signedBy: signer.id,
        recordedBy: user.id,
        signedAt: now,
      });
      // Written here rather than through recordAudit() so the audit row is part
      // of this transaction; it matches what recordAudit() writes.
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "radiology_order",
        entityId: orderId,
        patientId: enc?.patientId ?? null,
        action: "addendum",
        summary: `Addendum ${prior.length + 1} added to the signed ${order.studyName} report`,
        changes: [{ field: "Addendum", from: null, to: text }],
        reason,
      });
    });
  } catch (e) {
    if (e instanceof Refused) {
      revalidatePath(back);
      await flash(e.message, e.tone);
      redirect(back);
    }
    throw e;
  }

  revalidatePath("/radiology");
  revalidatePath("/radiology/reports");
  revalidatePath(back);
  await flash("Addendum signed. It is shown beneath the original report, and the referring doctor is alerted.");
  redirect(back);
}
