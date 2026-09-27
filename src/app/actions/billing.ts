"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, billLine, billPosting, encounter } from "@/lib/db";
import {
  computeLineShares,
  getBillingContext,
  getUnbilledItems,
  STATUS_BILLED,
  type SourceKind,
  type UnbilledItem,
} from "@/lib/billing";
import type { Payer } from "@/lib/db";
import { flash } from "@/lib/flash";

/**
 * Charge posting (§5.10) and bill finalisation (§5.11).
 *
 * Forward-only: charges are posted, never edited, voided or reversed. Every
 * derived charge writes a `bill_posting` row alongside its `bill_line`, which
 * is what keeps the unbilled list exact and makes a double-click harmless.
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

/** Inserts the bill line and its ledger entry. Returns false if already posted. */
function post(encounterId: number, item: UnbilledItem, payer: Payer): boolean {
  const [already] = db
    .select({ id: billPosting.id })
    .from(billPosting)
    .where(
      and(
        eq(billPosting.encounterId, encounterId),
        eq(billPosting.sourceKind, item.sourceKind),
        eq(billPosting.sourceId, item.sourceId)
      )
    )
    .limit(1)
    .all();
  if (already) return false;

  const shares = computeLineShares(item.category, item.qty, item.rate, payer);

  const [line] = db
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
    .returning({ id: billLine.id })
    .all();

  db.insert(billPosting)
    .values({
      encounterId,
      sourceKind: item.sourceKind,
      sourceId: item.sourceId,
      billLineId: line.id,
    })
    .run();

  return true;
}

/** Post one unbilled item — a consultation, a lab order, or a single bed-day. */
export async function postCharge(formData: FormData): Promise<void> {
  const encounterId = Number(formData.get("encounterId"));
  const sourceKind = String(formData.get("sourceKind") ?? "") as SourceKind;
  const sourceId = String(formData.get("sourceId") ?? "");

  const ctx = getBillingContext(encounterId);
  if (ctx) {
    const item = getUnbilledItems(encounterId).find(
      (i) => i.sourceKind === sourceKind && i.sourceId === sourceId
    );
    if (item) post(encounterId, item, ctx.payer);
  }

  refresh(encounterId);
  await flash("Charge posted to the bill.");
  redirect(`/billing/${encounterId}`);
}

/** Post every outstanding charge in one go — the walkthrough posts seven. */
export async function postAllCharges(formData: FormData): Promise<void> {
  const encounterId = Number(formData.get("encounterId"));

  const ctx = getBillingContext(encounterId);
  if (ctx) {
    for (const item of getUnbilledItems(encounterId)) post(encounterId, item, ctx.payer);
  }

  refresh(encounterId);
  await flash("All pending charges posted to the bill.");
  redirect(`/billing/${encounterId}`);
}

/**
 * Manual charge — pharmacy issues, procedures, nursing charges. No posting
 * ledger row: a manual line has no derived source to diff against.
 */
export async function addManualLine(formData: FormData): Promise<void> {
  const encounterId = Number(formData.get("encounterId"));
  const description = String(formData.get("description") ?? "").trim();
  const category = String(formData.get("category") ?? "").trim();
  const qty = Math.max(1, Math.trunc(Number(formData.get("qty"))) || 1);
  const rate = Math.max(0, Math.round(Number(formData.get("rate"))) || 0);

  const ctx = getBillingContext(encounterId);
  if (ctx && description && category) {
    const shares = computeLineShares(category, qty, rate, ctx.payer);
    db.insert(billLine)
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
      })
      .run();
  }

  refresh(encounterId);
  await flash("Charge added to the bill.");
  redirect(`/billing/${encounterId}`);
}

/** Closes the encounter at `billed` and hands the clerk the printed bill. */
export async function generateFinalBill(formData: FormData): Promise<void> {
  const encounterId = Number(formData.get("encounterId"));

  db.update(encounter)
    .set({ status: STATUS_BILLED })
    .where(eq(encounter.id, encounterId))
    .run();

  refresh(encounterId);
  await flash("Final bill generated.");
  redirect(`/print/bill/${encounterId}`);
}
