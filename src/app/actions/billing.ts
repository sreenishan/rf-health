"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, admission, billLine, billPosting, billVoid, claim, encounter, first } from "@/lib/db";
import { VOID_REASONS } from "@/lib/constants";
import { recordAudit } from "@/lib/audit";
import { inr } from "@/lib/money";
import {
  computeLineShares,
  getBillingContext,
  getUnbilledItems,
  STATUS_BILLED,
  billNo,
  getBillSummary,
  type SourceKind,
  type UnbilledItem,
} from "@/lib/billing";
import type { Payer } from "@/lib/db";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";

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
async function post(encounterId: number, item: UnbilledItem, payer: Payer): Promise<boolean> {
  const [already] = await db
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
  if (already) return false;

  const shares = computeLineShares(item.category, item.qty, item.rate, payer);

  const [line] = await db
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

  await db.insert(billPosting)
        .values({
          encounterId,
          sourceKind: item.sourceKind,
          sourceId: item.sourceId,
          billLineId: line.id,
        });

  return true;
}

/** Post one unbilled item — a consultation, a lab order, or a single bed-day. */
export async function postCharge(formData: FormData): Promise<void> {
  await authorize(["billing"]);
  const encounterId = Number(formData.get("encounterId"));
  const sourceKind = String(formData.get("sourceKind") ?? "") as SourceKind;
  const sourceId = String(formData.get("sourceId") ?? "");

  const ctx = await getBillingContext(encounterId);
  if (ctx) {
    const item = (await getUnbilledItems(encounterId)).find(
      (i) => i.sourceKind === sourceKind && i.sourceId === sourceId
    );
    if (item) await post(encounterId, item, ctx.payer);
  }

  refresh(encounterId);
  await flash("Charge posted to the bill.");
  redirect(`/billing/${encounterId}`);
}

/** Post every outstanding charge in one go — the walkthrough posts seven. */
export async function postAllCharges(formData: FormData): Promise<void> {
  await authorize(["billing"]);
  const encounterId = Number(formData.get("encounterId"));

  const ctx = await getBillingContext(encounterId);
  if (ctx) {
    for (const item of (await getUnbilledItems(encounterId))) await post(encounterId, item, ctx.payer);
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
  await authorize(["billing"]);
  const encounterId = Number(formData.get("encounterId"));
  const description = String(formData.get("description") ?? "").trim();
  const category = String(formData.get("category") ?? "").trim();
  const qty = Math.max(1, Math.trunc(Number(formData.get("qty"))) || 1);
  const rate = Math.max(0, Math.round(Number(formData.get("rate"))) || 0);

  const ctx = await getBillingContext(encounterId);
  if (ctx && description && category) {
    const shares = computeLineShares(category, qty, rate, ctx.payer);
    await db.insert(billLine)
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
  }

  refresh(encounterId);
  await flash("Charge added to the bill.");
  redirect(`/billing/${encounterId}`);
}

/** Closes the encounter at `billed` and hands the clerk the printed bill. */
export async function generateFinalBill(formData: FormData): Promise<void> {
  await authorize(["billing"]);
  const encounterId = Number(formData.get("encounterId"));

  await db.update(encounter)
        .set({ status: STATUS_BILLED })
        .where(eq(encounter.id, encounterId));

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
  const user = await authorize(["billing"]);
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

  await db.transaction(async (tx) => {
        await tx.insert(billVoid)
                .values({ encounterId, billNo: number, gross, reason, voidedBy: user.id, voidedAt: new Date() });
        await tx.update(encounter).set({ status: reopenedAs }).where(eq(encounter.id, encounterId));
      });

  await recordAudit({
    entity: "bill",
    entityId: encounterId,
    patientId: enc.patientId,
    action: "voided",
    summary: `Bill ${number} (${inr(gross)}) voided; the visit is reopened for billing`,
    changes: [{ field: "Bill status", from: "Final", to: "Voided" }],
    reason,
  });

  refresh(encounterId);
  revalidatePath("/billing/history");
  await flash(`Bill ${number} voided. Correct the charges, then generate the revised bill.`);
  redirect(back);
}
