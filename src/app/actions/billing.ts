"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db, admission, auditLog, billLine, billLineReversal, billPosting, billVoid, claim, discountRequest, encounter, first } from "@/lib/db";
import { DISCOUNT_CATEGORY, OPEN_DISCOUNT_REQUEST } from "@/lib/payments";
import { REVERSAL_REASONS, VOID_REASONS } from "@/lib/constants";
import { inr } from "@/lib/money";
import {
  billableStatus,
  computeLineShares,
  CONFIRM_SEPARATE_CONSULTATION,
  consultationLineOnBill,
  consultationServiceName,
  finalBillRefusal,
  getBillingContext,
  getPendingCharges,
  getPostedLines,
  getUnbilledItems,
  lockChargeableEncounter,
  missingConsultationTariff,
  reversalOpen,
  STATUS_BILLED,
  billNo,
  getBillSummary,
  type SourceKind,
  type UnbilledItem,
} from "@/lib/billing";
import type { Payer } from "@/lib/db";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";
import { isUniqueViolation } from "@/lib/db/errors";
import { CLOSED_VISIT_NO_CHARGES, isClosedVisit } from "@/lib/visit-closure";
import {
  alreadySent,
  alreadySubmitted,
  claimSubmission,
  sentOnce,
  submissionOf,
  type Submission,
} from "@/lib/submission";

/**
 * Charge posting (§5.10) and bill finalisation (§5.11).
 *
 * Forward-only: charges are posted, never edited or deleted. Every derived
 * charge writes a `bill_posting` row alongside its `bill_line`, which is what
 * keeps the unbilled list exact and makes a double-click harmless. Two
 * owner-approved corrections exist, both audited: a final bill is voided and
 * reissued (`voidBill`), and while it is voided a wrong charge line is reversed
 * by a new negative entry (`reverseBillLine`).
 *
 * Money never arrives from the browser for derived items — the Post buttons
 * submit only (sourceKind, sourceId) and the rate is re-read from the service
 * master, the lab order or the ward tariff here on the server.
 */

function refresh(encounterId: number) {
  revalidatePath("/billing");
  revalidatePath("/billing/history");
  revalidatePath(`/billing/${encounterId}`);
  revalidatePath(`/print/bill/${encounterId}`);
}

/** Refusal shown when a charge arrives after the final bill has been raised. */
const BILL_IS_FINAL = "This bill is final. Void it before posting further charges.";

/**
 * The refusal for a charge on a visit that takes none: billed (void the bill
 * first), or closed without a consultation (there is no bill to void).
 */
const notChargeable = (why: "billed" | "closed") => (why === "closed" ? CLOSED_VISIT_NO_CHARGES : BILL_IS_FINAL);

/** Read before the lock (and decided again under it): why this visit takes no charge, or null. */
function statusRefusal(status: string): string | null {
  if (status === STATUS_BILLED) return BILL_IS_FINAL;
  return isClosedVisit(status) ? CLOSED_VISIT_NO_CHARGES : null;
}

/** Thrown inside a transaction to roll it back, carrying the sentence to show. */
class Refused extends Error {}

/** Refusal shown when the visit consultation is posted over a Consultation line without the confirmation. */
const CONSULTATION_NOT_CONFIRMED =
  "Not posted. This bill already has a line in category Consultation, so the visit consultation may already be charged. Post it only if it is a separate consultation, and tick the box that says so.";

/** Refusal shown when Post All meets a Consultation line added while the screen was open. */
const CONSULTATION_ADDED_MEANWHILE =
  "Nothing was posted. A line in category Consultation is now on this bill, so the visit consultation may already be charged. Review the unbilled items and post again.";

/**
 * Why the room rent of a day still running is not posted (see `running` on
 * UnbilledItem): a bed move later in the day can still change its ward, and a
 * posted day is never priced again.
 */
const DAY_STILL_RUNNING =
  "The room rent of the day still running is posted once its 24 hours are up, or at discharge, so a bed move later in the day is still charged right.";

/**
 * What `post` did: posted (or found already posted), refused because the visit
 * is billed or was closed without a consultation, or refused because the visit
 * consultation would land on top of a Consultation line without the clerk's
 * confirmation. Nothing is written when it refuses.
 */
type PostOutcome = "posted" | "billed" | "closed" | "consultation_on_bill" | "specialty_changed";

/** The visit's specialty changed between pricing its consultation and posting it. */
const SPECIALTY_CHANGED_CHARGE =
  "Not posted. This visit's specialty was changed a moment ago, so its consultation is priced differently. Review the charges and post again.";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Has this derived item already been posted on this encounter? */
async function postedAlready(tx: Tx, encounterId: number, item: UnbilledItem): Promise<boolean> {
  const [row] = await tx
        .select({ id: billPosting.id })
        .from(billPosting)
        .where(
          and(
            eq(billPosting.encounterId, encounterId),
            eq(billPosting.sourceKind, item.sourceKind),
            eq(billPosting.sourceId, item.sourceId)
          )
        )
        .limit(1);
  return !!row;
}

/**
 * Posts derived charges. Each bill line and its ledger entry are written in one
 * transaction, so a line never lands without the posting that stops it being
 * billed again. The encounter row is locked first (see `lockChargeableEncounter`),
 * which refuses a visit already billed or closed without a consultation, and
 * queues a second posting of the same
 * item behind the first, so the ledger re-read below sees it and skips it.
 *
 * The visit consultation is never posted on top of a line in category
 * Consultation unless `confirmedConsultation` (the clerk ticked that it is a
 * separate consultation). Checked behind the same lock that adding a manual
 * line takes, so a line added a moment ago is seen, and before anything is
 * written, so a refusal writes nothing.
 *
 * The form's one-time token (`sent`) is claimed behind the same lock, once
 * nothing refuses: the same Post or Post All form sent twice throws
 * AlreadySubmitted and is told "Already recorded" (@/lib/submission).
 */
async function post(
  encounterId: number,
  items: UnbilledItem[],
  payer: Payer,
  sent: Submission,
  confirmedConsultation = false
): Promise<PostOutcome> {
  return await db.transaction(async (tx): Promise<PostOutcome> => {
        const lock = await lockChargeableEncounter(tx, encounterId);
        if (lock !== "ok") return lock;

        const consultation = items.find((i) => i.sourceKind === "consultation");
        // The consultation was priced by the visit's specialty before this
        // lock; a specialty change (changeVisitSpecialty, under the same lock,
        // refused once a charge exists) may have come in between. Re-read here:
        // a consultation priced for another specialty is refused, nothing written.
        if (consultation) {
          const now = await tx.select({ department: encounter.department }).from(encounter).where(eq(encounter.id, encounterId)).then(first);
          if (!now || consultation.description !== consultationServiceName(now.department)) return "specialty_changed" as const;
        }
        if (
          consultation &&
          !confirmedConsultation &&
          !(await postedAlready(tx, encounterId, consultation)) &&
          (await consultationLineOnBill(tx, encounterId))
        ) {
          return "consultation_on_bill" as const;
        }

        await claimSubmission(tx, sent);
        for (const item of items) {
          if (await postedAlready(tx, encounterId, item)) continue;

          const shares = computeLineShares(item.category, item.qty, item.rate, payer);

          const [line] = await tx
                .insert(billLine)
                .values({
                  encounterId,
                  category: item.category,
                  description: item.description,
                  qty: item.qty,
                  rate: item.rate,
                  amount: shares.amount,
                  payerShare: shares.payerShare,
                  patientShare: shares.patientShare,
                  createdAt: new Date(),
                })
                .returning({ id: billLine.id });

          await tx.insert(billPosting)
                .values({
                  encounterId,
                  sourceKind: item.sourceKind,
                  sourceId: item.sourceId,
                  billLineId: line.id,
                });
        }
        return "posted" as const;
      });
}

/**
 * Post one unbilled item — a consultation, a lab order, a study or a single
 * bed-day. The visit consultation, when the bill already has a Consultation
 * line (possibly already charged, see `PendingCharges`), is posted only with
 * the form's CONFIRM_SEPARATE_CONSULTATION ticked; otherwise it is refused and
 * nothing is written. A bed-day still running on an open stay is refused too
 * (the screen offers no Post for it): it is posted once it has ended.
 */
export async function postCharge(formData: FormData): Promise<void> {
  const user = await authorize(["billing"]);
  const encounterId = Number(formData.get("encounterId"));
  const sourceKind = String(formData.get("sourceKind") ?? "") as SourceKind;
  const sourceId = String(formData.get("sourceId") ?? "");
  const confirmedConsultation = formData.get(CONFIRM_SEPARATE_CONSULTATION) === "yes";
  const back = `/billing/${encounterId}`;
  const sent = submissionOf(formData, "postCharge", user.id);

  const ctx = await getBillingContext(encounterId);
  if (ctx) {
    const refused = statusRefusal(ctx.encounter.status);
    if (refused) {
      await flash(refused, "error");
      redirect(back);
    }
    const pending = await getPendingCharges(encounterId);
    const item = [...pending.outstanding, ...(pending.possiblyCharged ? [pending.possiblyCharged] : [])].find(
      (i) => i.sourceKind === sourceKind && i.sourceId === sourceId
    );
    if (item?.running) {
      await flash(`Not posted. ${DAY_STILL_RUNNING}`, "error");
      redirect(back);
    }
    // No longer pending because this very form posted it: say so.
    if (!item && (await alreadySubmitted(sent))) await alreadySent(back);
    const outcome = item
      ? await sentOnce(back, () => post(encounterId, [item], ctx.payer, sent, confirmedConsultation))
      : "posted";
    if (outcome === "billed" || outcome === "closed") {
      refresh(encounterId);
      await flash(notChargeable(outcome), "error");
      redirect(back);
    }
    if (outcome === "consultation_on_bill") {
      refresh(encounterId);
      await flash(CONSULTATION_NOT_CONFIRMED, "error");
      redirect(back);
    }
    if (outcome === "specialty_changed") {
      refresh(encounterId);
      await flash(SPECIALTY_CHANGED_CHARGE, "error");
      redirect(back);
    }
  }

  refresh(encounterId);
  await flash("Charge posted to the bill.");
  redirect(back);
}

/**
 * Post every outstanding charge in one go — the walkthrough posts seven. A
 * visit consultation that is possibly already charged is not outstanding, so
 * it is never posted from here (see `postCharge`). A bed-day still running on
 * an open stay is left out and stays listed: it is posted once it has ended.
 */
export async function postAllCharges(formData: FormData): Promise<void> {
  const user = await authorize(["billing"]);
  const encounterId = Number(formData.get("encounterId"));
  const back = `/billing/${encounterId}`;
  const sent = submissionOf(formData, "postAllCharges", user.id);

  let heldBack = 0;
  let postedAny = true;
  const ctx = await getBillingContext(encounterId);
  if (ctx) {
    const refused = statusRefusal(ctx.encounter.status);
    if (refused) {
      await flash(refused, "error");
      redirect(back);
    }
    const outstanding = await getUnbilledItems(encounterId);
    const items = outstanding.filter((i) => !i.running);
    heldBack = outstanding.length - items.length;
    postedAny = items.length > 0;
    // Run even with nothing left to post: the same form sent again finds its
    // token claimed and is told so, rather than "posted".
    const outcome = await sentOnce(back, () => post(encounterId, items, ctx.payer, sent));
    if (outcome === "billed" || outcome === "closed") {
      refresh(encounterId);
      await flash(notChargeable(outcome), "error");
      redirect(back);
    }
    if (outcome === "consultation_on_bill") {
      refresh(encounterId);
      await flash(CONSULTATION_ADDED_MEANWHILE, "error");
      redirect(back);
    }
    if (outcome === "specialty_changed") {
      refresh(encounterId);
      await flash(SPECIALTY_CHANGED_CHARGE, "error");
      redirect(back);
    }
  }

  refresh(encounterId);
  if (heldBack === 0) await flash("All pending charges posted to the bill.");
  else if (postedAny) await flash(`Charges posted to the bill. ${DAY_STILL_RUNNING}`);
  else await flash(`Nothing was posted. ${DAY_STILL_RUNNING}`, "error");
  redirect(back);
}

/**
 * Manual charge — pharmacy issues, procedures, nursing charges. No posting
 * ledger row: a manual line has no derived source to diff against, so the
 * form's one-time token is what makes the same line sent twice land once
 * (@/lib/submission); the next line is a new form.
 */
export async function addManualLine(formData: FormData): Promise<void> {
  const user = await authorize(["billing"]);
  const encounterId = Number(formData.get("encounterId"));
  const sent = submissionOf(formData, "addManualLine", user.id);
  const description = String(formData.get("description") ?? "").trim();
  const category = String(formData.get("category") ?? "").trim();
  const qty = Math.max(1, Math.trunc(Number(formData.get("qty"))) || 1);
  const rate = Math.max(0, Math.round(Number(formData.get("rate"))) || 0);
  const back = `/billing/${encounterId}`;

  const ctx = await getBillingContext(encounterId);
  const refused = ctx && statusRefusal(ctx.encounter.status);
  if (refused) {
    await flash(refused, "error");
    redirect(back);
  }
  // A discount is given from the Payments panel (applyDiscount), with its
  // reason and the approval limit; never as a charge line.
  if (category === DISCOUNT_CATEGORY) {
    await flash("Nothing was added. A discount is given from the Payments panel, with its reason.", "error");
    redirect(back);
  }
  if (ctx && description && category) {
    const shares = computeLineShares(category, qty, rate, ctx.payer);
    const added = await sentOnce(back, () => db.transaction(async (tx) => {
          const lock = await lockChargeableEncounter(tx, encounterId);
          if (lock !== "ok") return lock;
          await claimSubmission(tx, sent);
          await tx.insert(billLine)
                .values({
                  encounterId,
                  category,
                  description,
                  qty,
                  rate,
                  amount: shares.amount,
                  payerShare: shares.payerShare,
                  patientShare: shares.patientShare,
                  createdAt: new Date(),
                });
          return "added" as const;
        }));
    if (added !== "added") {
      refresh(encounterId);
      await flash(notChargeable(added), "error");
      redirect(back);
    }
  }

  refresh(encounterId);
  await flash("Charge added to the bill.");
  redirect(back);
}

/**
 * Closes the encounter at `billed` and hands the clerk the printed bill.
 *
 * Only a discharged inpatient or a consulted outpatient can be billed, with
 * every outstanding derived charge posted and at least one line on the bill:
 * the same rule the screen uses to offer the button (`finalBillRefusal`). A
 * visit consultation that a Consultation line on the bill possibly already
 * charges is not outstanding, so it does not hold the bill up (see
 * `PendingCharges` in @/lib/billing).
 *
 * Decided in one transaction behind the encounter's row lock
 * (`lockChargeableEncounter`), the lock that posting a charge, adding a line and
 * reversing one take, and every check reads inside it. So a write at this
 * moment either commits first and is seen (a charge lands on the bill; a
 * Consultation line reversed makes the visit consultation outstanding and the
 * bill is refused) or waits and then finds the visit billed. A second click
 * waits the same way and is refused.
 */
export async function generateFinalBill(formData: FormData): Promise<void> {
  await authorize(["billing"]);
  const encounterId = Number(formData.get("encounterId"));
  const back = `/billing/${encounterId}`;

  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  if (!enc) redirect("/billing");

  const now = new Date();
  const refusal = await db.transaction(async (tx): Promise<string | null> => {
        const lock = await lockChargeableEncounter(tx, encounterId);
        if (lock === "closed") return CLOSED_VISIT_NO_CHARGES;
        // Read after the lock (or after the write that billed the visit), so current.
        const current = (await tx.select().from(encounter).where(eq(encounter.id, encounterId)).then(first)) ?? enc;
        if (lock !== "ok") return finalBillRefusal(current, 0, 0) ?? "This visit cannot be billed.";

        const ready = billableStatus(current.type);
        const refused = finalBillRefusal(
          current,
          (await getUnbilledItems(encounterId, now, tx)).length,
          (await getPostedLines(encounterId, tx)).length,
          await missingConsultationTariff(current, tx)
        );
        if (refused || !ready) return refused ?? "This visit cannot be billed.";
        // A discount is applied before the final bill (owner, 24 Nov 2026), so
        // one awaiting approval, or approved and not yet applied, holds it up.
        // applyDiscount and decideDiscountRequest take this row lock too.
        const openDiscount = await tx
              .select({ id: discountRequest.id })
              .from(discountRequest)
              .where(and(eq(discountRequest.encounterId, encounterId), inArray(discountRequest.status, ["pending", "approved"])))
              .then(first);
        if (openDiscount) return OPEN_DISCOUNT_REQUEST;

        const closed = await tx
              .update(encounter)
              .set({ status: STATUS_BILLED, endedAt: sql`coalesce(${encounter.endedAt}, ${now})` })
              .where(and(eq(encounter.id, encounterId), eq(encounter.status, ready)));
        return closed.rowCount === 1
          ? null
          : "This visit changed while the bill was being generated. Review it and try again.";
      });
  if (refusal) {
    refresh(encounterId);
    await flash(refusal, "error");
    redirect(back);
  }

  refresh(encounterId);
  await flash("Final bill generated.");
  redirect(`/print/bill/${encounterId}`);
}

/**
 * Void a final bill. The voided bill is kept on record (number, total, reason,
 * who and when), the visit reopens for billing, and the next final bill is
 * issued as a revision (…-R1). Not possible once an insurance claim has been
 * filed against the bill: that claim has to be resolved first.
 */
export async function voidBill(formData: FormData): Promise<void> {
  const user = await authorize(["billing"], "voidBill");
  const encounterId = Number(formData.get("encounterId"));
  const reason = String(formData.get("reason") ?? "");
  const back = `/billing/${encounterId}`;

  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  if (!enc || enc.status !== STATUS_BILLED) redirect(back);
  if (!(VOID_REASONS as readonly string[]).includes(reason)) {
    await flash("Choose a reason for voiding the bill.", "error");
    redirect(back);
  }
  if ((await db.select({ id: claim.id }).from(claim).where(eq(claim.encounterId, encounterId)).then(first))) {
    await flash("An insurance claim has been filed against this bill. Resolve the claim before voiding.", "error");
    redirect(back);
  }

  const number = await billNo(encounterId);
  const gross = (await getBillSummary(encounterId)).gross;
  const stay = await db.select({ id: admission.id }).from(admission).where(eq(admission.encounterId, encounterId)).then(first);
  const reopenedAs = stay ? "discharged" : "consulted";

  // The void, the reopened visit and its audit row commit together or not at
  // all. Reopening is conditional on the visit still being billed (a second
  // click finds it reopened), and the claim check is repeated once that update
  // holds the row, so a claim filed a moment ago is still seen.
  const now = new Date();
  try {
    await db.transaction(async (tx) => {
          const reopened = await tx
                .update(encounter)
                .set({ status: reopenedAs })
                .where(and(eq(encounter.id, encounterId), eq(encounter.status, STATUS_BILLED)));
          if (reopened.rowCount !== 1) throw new Refused("This bill has already been voided.");

          const filed = await tx
                .select({ id: claim.id })
                .from(claim)
                .where(eq(claim.encounterId, encounterId))
                .then(first);
          if (filed) {
            throw new Refused("An insurance claim has been filed against this bill. Resolve the claim before voiding.");
          }

          await tx.insert(billVoid)
                .values({ encounterId, billNo: number, gross, reason, voidedBy: user.id, voidedAt: now });

          // Written here rather than through recordAudit() so the audit row is part
          // of this transaction; the row matches what recordAudit() writes.
          await tx.insert(auditLog)
                .values({
                  at: now,
                  userId: user.id,
                  entity: "bill",
                  entityId: encounterId,
                  patientId: enc.patientId,
                  action: "voided",
                  summary: `Bill ${number} (${inr(gross)}) voided; the visit is reopened for billing`,
                  changes: [{ field: "Bill status", from: "Final", to: "Voided" }],
                  reason,
                });
        });
  } catch (e) {
    if (e instanceof Refused) {
      refresh(encounterId);
      await flash(e.message, "error");
      redirect(back);
    }
    throw e;
  }

  refresh(encounterId);
  revalidatePath("/billing/history");
  await flash(`Bill ${number} voided. Correct the charges, then generate the revised bill.`);
  redirect(back);
}

/** The longest note kept with a reversal. A longer one is refused, never cut. */
const REVERSAL_NOTE_MAX = 300;

/** Refusal when a reversal arrives for a line already reversed (or two race). */
const ALREADY_REVERSED = "That charge has already been reversed.";

/**
 * Reverse one wrong charge line on a voided bill (GAP-010, an owner-approved
 * exception to forward-only). The line is never edited or deleted: a NEW line
 * is written in the same category and at the same rate with the qty, amount,
 * payer share and patient share negated, named "Reversal of <description>",
 * and `bill_line_reversal` links the two with the reason, the optional note,
 * who and when. Both lines stay on the bill and every total nets them, so the
 * revised (-R) bill and any claim raised on it carry the net amount.
 *
 * Allowed only while the visit is reopened after a void (`reversalOpen`): not on
 * a billed visit, not on a line of another encounter, not on a line already
 * reversed and not on a reversal entry. Full reversal of one line only. A
 * reversed derived charge stays posted in the ledger, so it is never derived
 * again; a corrected charge goes on as a manual line.
 *
 * The encounter row is locked first, the way posting a charge and generating
 * the final bill lock it, so the checks below see every write before this one
 * and a second reversal of the same line queues behind the first and is
 * refused. The unique index on the reversed line refuses it too if it ever got
 * past. The audit row is written in the same transaction.
 */
export async function reverseBillLine(formData: FormData): Promise<void> {
  const user = await authorize(["billing"], "reverseBillLine");
  const encounterId = Number(formData.get("encounterId"));
  if (!Number.isInteger(encounterId) || encounterId <= 0) redirect("/billing");
  const lineId = Number(formData.get("lineId"));
  const reason = String(formData.get("reason") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  const back = `/billing/${encounterId}`;

  if (!Number.isInteger(lineId) || lineId <= 0) {
    await flash("Choose the charge to reverse.", "error");
    redirect(back);
  }
  if (!(REVERSAL_REASONS as readonly string[]).includes(reason)) {
    await flash("Choose a reason for reversing the charge.", "error");
    redirect(back);
  }
  if (note.length > REVERSAL_NOTE_MAX) {
    await flash(`Nothing was reversed. Keep the note to ${REVERSAL_NOTE_MAX} characters.`, "error");
    redirect(back);
  }

  const now = new Date();
  let reversed: { description: string; amount: number };
  try {
    reversed = await db.transaction(async (tx) => {
          const enc = await tx
                .select({ status: encounter.status, patientId: encounter.patientId })
                .from(encounter)
                .where(eq(encounter.id, encounterId))
                .for("update")
                .then(first);
          if (!enc) throw new Refused("This visit was not found.");

          const [{ voids }] = await tx
                .select({ voids: sql<number>`count(*)::int` })
                .from(billVoid)
                .where(eq(billVoid.encounterId, encounterId));
          if (!reversalOpen(enc.status, Number(voids))) {
            throw new Refused(
              enc.status === STATUS_BILLED
                ? "This bill is final. Void it before reversing a charge."
                : "A charge can be reversed only while its final bill is voided."
            );
          }

          const line = await tx
                .select()
                .from(billLine)
                .where(and(eq(billLine.id, lineId), eq(billLine.encounterId, encounterId)))
                .then(first);
          if (!line) throw new Refused("That charge is not on this bill.");
          // A discount never takes the patient share below nothing (owner, 24
          // Nov 2026): a charge whose reversal would leave the discounts larger
          // than the patient share waits until a discount is reversed first.
          if (line.category !== DISCOUNT_CATEGORY && line.patientShare > 0) {
            const [{ patient, discounted }] = await tx
                  .select({
                    patient: sql<number>`coalesce(sum(${billLine.patientShare}), 0)::int`,
                    discounted: sql<number>`count(*) filter (where ${billLine.category} = ${DISCOUNT_CATEGORY})::int`,
                  })
                  .from(billLine)
                  .where(eq(billLine.encounterId, encounterId));
            if (Number(discounted) > 0 && Number(patient) - line.patientShare < 0) {
              throw new Refused(
                "Reversing this charge would leave the discounts larger than the patient share. Reverse a discount first, then this charge."
              );
            }
          }

          const link = await tx
                .select({ reversalLineId: billLineReversal.reversalLineId })
                .from(billLineReversal)
                .where(or(eq(billLineReversal.billLineId, lineId), eq(billLineReversal.reversalLineId, lineId)))
                .limit(1)
                .then(first);
          if (link?.reversalLineId === lineId) {
            throw new Refused("That line is a reversal entry. A reversal cannot itself be reversed.");
          }
          if (link) throw new Refused(ALREADY_REVERSED);

          const [entry] = await tx
                .insert(billLine)
                .values({
                  encounterId,
                  category: line.category,
                  description: `Reversal of ${line.description}`,
                  qty: -line.qty,
                  rate: line.rate,
                  amount: -line.amount,
                  payerShare: -line.payerShare,
                  patientShare: -line.patientShare,
                  createdAt: now,
                })
                .returning({ id: billLine.id });

          await tx.insert(billLineReversal)
                .values({
                  encounterId,
                  billLineId: line.id,
                  reversalLineId: entry.id,
                  reason,
                  note: note || null,
                  reversedBy: user.id,
                  reversedAt: now,
                });

          // Written here rather than through recordAudit() so the audit row is part
          // of this transaction; the row matches what recordAudit() writes.
          await tx.insert(auditLog)
                .values({
                  at: now,
                  userId: user.id,
                  entity: "bill",
                  entityId: encounterId,
                  patientId: enc.patientId,
                  action: "reversed",
                  summary: `Charge reversed: ${line.description} (${inr(line.amount)}); a reversal entry of ${inr(-line.amount)} was added to the bill`,
                  changes: [
                    {
                      field: "Charge",
                      from: `${line.description} · ${inr(line.amount)}`,
                      to: `Reversed by an entry of ${inr(-line.amount)}`,
                    },
                  ],
                  reason: note ? `${reason}. ${note}` : reason,
                });

          return { description: line.description, amount: line.amount };
        });
  } catch (e) {
    if (e instanceof Refused) {
      refresh(encounterId);
      await flash(e.message, "error");
      redirect(back);
    }
    if (isUniqueViolation(e)) {
      refresh(encounterId);
      await flash(ALREADY_REVERSED, "error");
      redirect(back);
    }
    throw e;
  }

  refresh(encounterId);
  await flash(
    `Charge reversed: ${reversed.description}. A reversal entry of ${inr(-reversed.amount)} is on the bill; generate the revised bill when the charges are right.`
  );
  redirect(back);
}
