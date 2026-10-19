"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { db, claim, encounter, encounterPayer, payer, preauth } from "@/lib/db";
import { getBillSummary, STATUS_BILLED } from "@/lib/billing";
import type { CLAIM_STATUS } from "@/lib/constants";
import { claimNo, getClaim, getPreauth, preauthNo } from "@/app/(app)/insurance/_lib/data";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";
import { isClosedVisit } from "@/lib/visit-closure";
import { alreadySent, alreadySubmitted, claimSubmission, sentOnce, submissionOf } from "@/lib/submission";

/**
 * Pre-authorisation (§5.12) and claims (§5.13).
 *
 * Forward-only, like everything else in this application. A pre-auth is raised
 * once and decided once; a claim is submitted once and settled once. There is
 * no edit, no re-open and no reversal anywhere below — every action refuses
 * quietly if the record it is asked to move has already moved.
 *
 * Money never arrives from the browser where the system already knows it. The
 * claimed amount is re-derived here from the payer share the billing desk
 * posted on the encounter's `bill_line` rows; the form carries no amount at all.
 */

/* Claim status handles, annotated against CLAIM_STATUS so a rename breaks the build. */
type ClaimStatus = keyof typeof CLAIM_STATUS;
const CLAIM_SUBMITTED: ClaimStatus = "submitted";
const CLAIM_QUERIED: ClaimStatus = "queried";
const CLAIM_SETTLED: ClaimStatus = "settled";
const CLAIM_REJECTED: ClaimStatus = "rejected";
/** A claim still awaiting the payer's final word; only these can be settled or rejected. */
const CLAIM_OPEN: ClaimStatus[] = [CLAIM_SUBMITTED, CLAIM_QUERIED];

function refresh(encounterId: number) {
  revalidatePath("/insurance");
  revalidatePath(`/insurance/${encounterId}`);
  revalidatePath("/insurance/claims");
  revalidatePath(`/insurance/claims/${encounterId}`);
}

/** Whole rupees, never negative, optionally capped at a ceiling. */
function rupees(value: FormDataEntryValue | null, cap?: number): number {
  const n = Math.max(0, Math.round(Number(value)) || 0);
  return cap === undefined ? n : Math.min(n, cap);
}

function text(value: FormDataEntryValue | null): string {
  return String(value ?? "").trim();
}

/** The payer carrying this encounter, read on the server rather than posted. */
async function payerFor(encounterId: number): Promise<{ id: number; type: string } | null> {
  const [row] = await db
      .select({ id: payer.id, type: payer.type })
      .from(encounterPayer)
      .innerJoin(payer, eq(payer.id, encounterPayer.payerId))
      .where(eq(encounterPayer.encounterId, encounterId))
      .limit(1);
  return row ?? null;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Pre-authorisation
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Raise the request. The request number is generated here from the encounter,
 * mirroring the bill series, so the pre-auth, the bill and the claim on one
 * admission read as one run of documents.
 *
 * A request already raised is never raised twice: that is read under the
 * encounter's row lock, so two requests sent at the same moment write one.
 * The same form sent again is told "Already recorded" (@/lib/submission).
 */
export async function raisePreauth(formData: FormData): Promise<void> {
  const user = await authorize(["insurance"]);
  const encounterId = Number(formData.get("encounterId"));
  const diagnosis = text(formData.get("diagnosis"));
  const estimatedAmount = rupees(formData.get("estimatedAmount"));
  const back = `/insurance/${encounterId}`;
  const sent = submissionOf(formData, "raisePreauth", user.id);

  const p = await payerFor(encounterId);
  // A cash patient has nobody to seek authorisation from.
  if (p && p.type !== "cash" && diagnosis) {
    // One instant for the row's date and its number's year.
    const requestedAt = new Date();
    // Never on a visit closed without a consultation, read under the row lock
    // closeVisit takes, so a close and a request on one visit never interleave.
    const raised = await sentOnce(back, () => db.transaction(async (tx) => {
      const [enc] = await tx
        .select({ status: encounter.status })
        .from(encounter)
        .where(eq(encounter.id, encounterId))
        .for("update");
      if (enc && isClosedVisit(enc.status)) return "closed" as const;
      const [already] = await tx
        .select({ id: preauth.id })
        .from(preauth)
        .where(eq(preauth.encounterId, encounterId))
        .limit(1);
      if (already) return "exists" as const;
      await claimSubmission(tx, sent);
      await tx.insert(preauth)
              .values({
                encounterId,
                payerId: p.id,
                requestNo: preauthNo(encounterId, requestedAt),
                diagnosis,
                estimatedAmount,
                status: "requested",
                requestedAt,
              });
      return "raised" as const;
    }));
    if (raised === "closed") {
      refresh(encounterId);
      await flash("Not raised. This visit was closed without a consultation; nothing can be requested on it.", "error");
      redirect(back);
    }
    // Raised by this very form a moment ago (back to back, or at the same moment).
    if (raised === "exists" && (await alreadySubmitted(sent))) await alreadySent(back);
  }

  refresh(encounterId);
  await flash("Pre-authorisation request raised.");
  redirect(back);
}

/**
 * Record what the payer came back with. Three outcomes, one write:
 *
 *  - approved — the full estimate is sanctioned, so the approved amount is the
 *    estimate itself and the typed figure is ignored;
 *  - partially approved — the payer sanctioned less, capped at the estimate;
 *  - rejected — nothing is sanctioned, and the remarks carry the reason.
 *
 * Only a request still awaiting a decision can be decided. The same decision
 * form sent twice is told "Already recorded" (@/lib/submission).
 */
export async function decidePreauth(formData: FormData): Promise<void> {
  const user = await authorize(["insurance"]);
  const encounterId = Number(formData.get("encounterId"));
  const decision = text(formData.get("decision"));
  const remarks = text(formData.get("remarks"));
  const back = `/insurance/${encounterId}`;
  const sent = submissionOf(formData, "decidePreauth", user.id);

  const existing = await getPreauth(encounterId);
  if (existing && existing.status === "requested") {
    const approvedAmount =
      decision === "approved"
        ? existing.estimatedAmount
        : decision === "partially_approved"
          ? rupees(formData.get("approvedAmount"), existing.estimatedAmount)
          : null;

    if (decision === "approved" || decision === "partially_approved" || decision === "rejected") {
      await sentOnce(back, () =>
        db.transaction(async (tx) => {
          await claimSubmission(tx, sent);
          await tx.update(preauth)
                    .set({
                      status: decision,
                      approvedAmount,
                      decidedAt: new Date(),
                      remarks: remarks || null,
                    })
                    .where(and(eq(preauth.id, existing.id), eq(preauth.status, "requested")));
        })
      );
    }
  } else if (await alreadySubmitted(sent)) {
    // Decided by this very form a moment ago.
    await alreadySent(back);
  }

  refresh(encounterId);
  await flash("Payer decision recorded.");
  redirect(back);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Claims
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Raise the claim on a final bill.
 *
 * The claimed amount is the payer's share of that bill — the sum of
 * `payer_share` across its posted `bill_line` rows, read back through
 * `getBillSummary`. A charge reversed while the bill was voided has a reversal
 * entry with its payer share negated, so the sum, and the claim, are net of
 * it. The hospital claims exactly what the billing desk posted
 * against the payer, so a claim can never disagree with the bill it is raised
 * on, and the browser never gets to name the figure.
 */
export async function submitClaim(formData: FormData): Promise<void> {
  const user = await authorize(["insurance", "billing"]);
  const encounterId = Number(formData.get("encounterId"));
  const sent = submissionOf(formData, "submitClaim", user.id);

  const [enc] = await db
      .select({ status: encounter.status })
      .from(encounter)
      .where(eq(encounter.id, encounterId))
      .limit(1);
  const back = `/insurance/claims/${encounterId}`;

  // A claim is raised on a final bill only: the amount claimed is that bill's
  // payer share, which is not settled until the bill is.
  if (enc && enc.status !== STATUS_BILLED) {
    await flash("Generate the final bill before raising a claim.", "error");
    redirect(back);
  }

  const p = await payerFor(encounterId);
  const claimedAmount = (await getBillSummary(encounterId)).payerTotal;

  if (enc && p && p.type !== "cash" && claimedAmount > 0 && !(await getClaim(encounterId))) {
    const filed = await sentOnce(back, () => db.transaction(async (tx) => {
          // Hold the encounter row, still billed, while the claim is written: a
          // void racing this either commits first (and the claim is refused) or
          // waits and then finds the claim. A second submit queues here too,
          // and the same form sent twice is then told "Already recorded".
          const [billed] = await tx
                .select({ id: encounter.id })
                .from(encounter)
                .where(and(eq(encounter.id, encounterId), eq(encounter.status, STATUS_BILLED)))
                .for("update");
          if (!billed) return false;
          await claimSubmission(tx, sent);
          const [already] = await tx
                .select({ id: claim.id })
                .from(claim)
                .where(eq(claim.encounterId, encounterId))
                .limit(1);
          if (already) return true;
          // One instant for the row's date and its number's year.
          const submittedAt = new Date();
          await tx.insert(claim)
                .values({
                  encounterId,
                  payerId: p.id,
                  claimNo: claimNo(encounterId, submittedAt),
                  claimedAmount,
                  status: CLAIM_SUBMITTED,
                  submittedAt,
                });
          return true;
        }));
    if (!filed) {
      refresh(encounterId);
      await flash("Generate the final bill before raising a claim.", "error");
      redirect(back);
    }
  } else if (await alreadySubmitted(sent)) {
    // Submitted by this very form a moment ago.
    await alreadySent(back);
  }

  refresh(encounterId);
  await flash("Claim submitted to the payer.");
  redirect(back);
}

/**
 * What the payer did with the claim, recorded from one form:
 *
 *  - queried — the payer has come back asking for documents (submitted only);
 *  - settled — what was paid and what was formally disallowed. Whatever the
 *    payer neither paid nor disallowed stays outstanding against the claim: a
 *    part payment on account is a real thing, and burying the remainder in a
 *    settlement percentage is exactly how it stops being chased;
 *  - rejected — the claim is repudiated, so nothing is settled and the whole
 *    claimed amount is disallowed. The recovery position then needs no special
 *    case: claimed − settled − disallowed still reads nil outstanding, and the
 *    write-off shows in full where the disallowances are counted.
 *
 * A claim already settled or rejected is never moved again. The same outcome
 * form sent twice is told "Already recorded" (@/lib/submission).
 */
export async function recordClaimOutcome(formData: FormData): Promise<void> {
  const user = await authorize(["insurance", "billing"]);
  const encounterId = Number(formData.get("encounterId"));
  const outcome = text(formData.get("outcome"));
  const remarks = text(formData.get("remarks"));
  const back = `/insurance/claims/${encounterId}`;
  const sent = submissionOf(formData, "recordClaimOutcome", user.id);

  const existing = await getClaim(encounterId);
  const open = existing && (CLAIM_OPEN as string[]).includes(existing.status);

  // The one write this outcome makes, from the statuses it may move.
  let change: { set: Partial<typeof claim.$inferInsert>; from: ClaimStatus[] } | null = null;
  if (existing && open) {
    if (outcome === "queried" && existing.status === CLAIM_SUBMITTED) {
      change = { set: { status: CLAIM_QUERIED, remarks: remarks || null }, from: [CLAIM_SUBMITTED] };
    } else if (outcome === "settled") {
      const settledAmount = rupees(formData.get("settledAmount"), existing.claimedAmount);
      const disallowedAmount = rupees(
        formData.get("disallowedAmount"),
        existing.claimedAmount - settledAmount
      );
      change = {
        set: {
          status: CLAIM_SETTLED,
          settledAmount,
          disallowedAmount,
          settledAt: new Date(),
          remarks: remarks || null,
        },
        from: CLAIM_OPEN,
      };
    } else if (outcome === "rejected") {
      change = {
        set: {
          status: CLAIM_REJECTED,
          settledAmount: 0,
          disallowedAmount: existing.claimedAmount,
          settledAt: new Date(),
          remarks: remarks || null,
        },
        from: CLAIM_OPEN,
      };
    }
  }

  if (existing && change) {
    const { set, from } = change;
    await sentOnce(back, () =>
      db.transaction(async (tx) => {
        await claimSubmission(tx, sent);
        await tx.update(claim)
                  .set(set)
                  .where(and(eq(claim.id, existing.id), inArray(claim.status, from)));
      })
    );
  } else if (await alreadySubmitted(sent)) {
    // Recorded by this very form a moment ago.
    await alreadySent(back);
  }

  refresh(encounterId);
  await flash("Claim outcome recorded.");
  redirect(back);
}
