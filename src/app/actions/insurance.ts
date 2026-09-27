"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, claim, encounter, encounterPayer, payer, preauth } from "@/lib/db";
import { getBillSummary } from "@/lib/billing";
import { claimNo, getClaim, getPreauth, preauthNo } from "@/app/(app)/insurance/_lib/data";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";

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
 */
export async function raisePreauth(formData: FormData): Promise<void> {
  await authorize(["insurance"]);
  const encounterId = Number(formData.get("encounterId"));
  const diagnosis = text(formData.get("diagnosis"));
  const estimatedAmount = rupees(formData.get("estimatedAmount"));

  const p = await payerFor(encounterId);
  // A cash patient has nobody to seek authorisation from, and a request already
  // raised is never raised twice.
  if (p && p.type !== "cash" && diagnosis && !(await getPreauth(encounterId))) {
    await db.insert(preauth)
            .values({
              encounterId,
              payerId: p.id,
              requestNo: preauthNo(encounterId),
              diagnosis,
              estimatedAmount,
              status: "requested",
              requestedAt: new Date(),
            });
  }

  refresh(encounterId);
  await flash("Pre-authorisation request raised.");
  redirect(`/insurance/${encounterId}`);
}

/**
 * Record what the payer came back with. Three outcomes, one write:
 *
 *  - approved — the full estimate is sanctioned, so the approved amount is the
 *    estimate itself and the typed figure is ignored;
 *  - partially approved — the payer sanctioned less, capped at the estimate;
 *  - rejected — nothing is sanctioned, and the remarks carry the reason.
 *
 * Only a request still awaiting a decision can be decided.
 */
export async function decidePreauth(formData: FormData): Promise<void> {
  await authorize(["insurance"]);
  const encounterId = Number(formData.get("encounterId"));
  const decision = text(formData.get("decision"));
  const remarks = text(formData.get("remarks"));

  const existing = await getPreauth(encounterId);
  if (existing && existing.status === "requested") {
    const approvedAmount =
      decision === "approved"
        ? existing.estimatedAmount
        : decision === "partially_approved"
          ? rupees(formData.get("approvedAmount"), existing.estimatedAmount)
          : null;

    if (decision === "approved" || decision === "partially_approved" || decision === "rejected") {
      await db.update(preauth)
                .set({
                  status: decision,
                  approvedAmount,
                  decidedAt: new Date(),
                  remarks: remarks || null,
                })
                .where(and(eq(preauth.id, existing.id), eq(preauth.status, "requested")));
    }
  }

  refresh(encounterId);
  await flash("Payer decision recorded.");
  redirect(`/insurance/${encounterId}`);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Claims
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Raise the claim on a final bill.
 *
 * The claimed amount is the payer's share of that bill — the sum of
 * `payer_share` across its posted `bill_line` rows, read back through
 * `getBillSummary`. The hospital claims exactly what the billing desk posted
 * against the payer, so a claim can never disagree with the bill it is raised
 * on, and the browser never gets to name the figure.
 */
export async function submitClaim(formData: FormData): Promise<void> {
  await authorize(["insurance", "billing"]);
  const encounterId = Number(formData.get("encounterId"));

  const [enc] = await db
      .select({ status: encounter.status })
      .from(encounter)
      .where(eq(encounter.id, encounterId))
      .limit(1);
  const p = await payerFor(encounterId);
  const claimedAmount = (await getBillSummary(encounterId)).payerTotal;

  if (enc && p && p.type !== "cash" && claimedAmount > 0 && !(await getClaim(encounterId))) {
    await db.insert(claim)
            .values({
              encounterId,
              payerId: p.id,
              claimNo: claimNo(encounterId),
              claimedAmount,
              status: "submitted",
              submittedAt: new Date(),
            });
  }

  refresh(encounterId);
  await flash("Claim submitted to the payer.");
  redirect(`/insurance/claims/${encounterId}`);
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
 * A claim already settled or rejected is never moved again.
 */
export async function recordClaimOutcome(formData: FormData): Promise<void> {
  await authorize(["insurance", "billing"]);
  const encounterId = Number(formData.get("encounterId"));
  const outcome = text(formData.get("outcome"));
  const remarks = text(formData.get("remarks"));

  const existing = await getClaim(encounterId);
  const open = existing && (existing.status === "submitted" || existing.status === "queried");

  if (existing && open) {
    if (outcome === "queried" && existing.status === "submitted") {
      await db.update(claim)
                .set({ status: "queried", remarks: remarks || null })
                .where(and(eq(claim.id, existing.id), eq(claim.status, "submitted")));
    } else if (outcome === "settled") {
      const settledAmount = rupees(formData.get("settledAmount"), existing.claimedAmount);
      const disallowedAmount = rupees(
        formData.get("disallowedAmount"),
        existing.claimedAmount - settledAmount
      );
      await db.update(claim)
                .set({
                  status: "settled",
                  settledAmount,
                  disallowedAmount,
                  settledAt: new Date(),
                  remarks: remarks || null,
                })
                .where(eq(claim.id, existing.id));
    } else if (outcome === "rejected") {
      await db.update(claim)
                .set({
                  status: "rejected",
                  settledAmount: 0,
                  disallowedAmount: existing.claimedAmount,
                  settledAt: new Date(),
                  remarks: remarks || null,
                })
                .where(eq(claim.id, existing.id));
    }
  }

  refresh(encounterId);
  await flash("Claim outcome recorded.");
  redirect(`/insurance/claims/${encounterId}`);
}
