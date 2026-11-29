"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { asset, assetConditionChange, assetTransfer, auditLog, db, department, first, one, type AppUser } from "@/lib/db";
import { authorize, landingFor } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { diffFields, type Change } from "@/lib/audit";
import { isUniqueViolation } from "@/lib/db/errors";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { recordActionRefused } from "@/lib/security-log";
import { hasModule } from "@/lib/modules";
import { isIsoDate } from "@/lib/staff";
import { withParams } from "@/lib/scheduling";
import { headsOf, worksIn } from "@/lib/asset-data";
import {
  ASSET_CATEGORY_LABEL,
  ASSET_CONDITION_LABEL,
  ASSET_STATUS_LABEL,
  EDITABLE_STATUSES,
  OPEN_TRANSFER_STATUSES,
  canDecideTransfer,
  canReceiveTransfer,
  fmtRupees,
  isAssetCategory,
  isAssetCondition,
  normaliseAssetTag,
  transferRefusal,
  type AssetCategory,
  type AssetCondition,
  type AssetStatus,
} from "@/lib/assets";

/**
 * Equipment and asset inventory, with asset transfer (hospital feedback step
 * 5b, owner approval 18 Nov 2026, step 5 design note section 1).
 *
 * Who: the administrator, and a login granted the Assets module. A module is
 * not a role, so each action's role check names every role (any login may
 * hold the grant) and the next statement asks hasModule (requireAssets): a
 * login without the module is refused, with a security event, exactly as a
 * role check refuses. The transfer decision is narrower again: the
 * administrator or a head of the receiving department (departmentHeads in
 * @/lib/assets); the receipt, the administrator or a login whose staff record
 * is in the receiving department.
 *
 * Nothing is deleted: an asset is disposed with a reason. Every write locks
 * the row it changes (the asset; a transfer and then its asset), claims the
 * form's one-time token, writes, and writes its audit_log row (entities
 * "asset" and "asset_transfer"; no patient) in the same transaction. A
 * transfer step also guards its UPDATE on the status it expects and checks
 * that one row changed.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A positive integer id from the form, or null. */
function idOf(fd: FormData, key: string): number | null {
  const n = Number(str(fd, key));
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

/** Thrown inside a transaction to roll it back with a refusal to show. */
class Refused extends Error {}

const LIST = "/assets";
const TRANSFERS = "/assets/transfers";
const assetPath = (id: number) => `/assets/${id}`;

/** Free text kept short: a note, a reason or a comment. */
const TEXT_MAX = 500;

/**
 * The second check, after the role check: the administrator, or a login
 * holding the Assets module now. Refused like a role check: a security
 * event naming the action, an error toast, and back to the login's landing.
 */
async function requireAssets(me: AppUser, action: string): Promise<void> {
  if (await hasModule(me, "assets")) return;
  await recordActionRefused(me, ["admin"], action);
  await flash("Assets is not among your modules. Ask the administrator to grant it on Module Access.", "error");
  redirect(landingFor(me.role));
}

/** Run `work`; a Refused becomes the message on `back`, and a clash on the open-transfer index a plain refusal. */
async function refusing<T>(back: string, work: () => Promise<T>): Promise<T> {
  try {
    return await sentOnce(back, work);
  } catch (e) {
    if (e instanceof Refused) {
      await flash(e.message, "error");
      redirect(back);
    }
    throw e;
  }
}

async function audit(
  tx: Tx,
  userId: number,
  e: {
    entity: "asset" | "asset_transfer";
    entityId: number;
    action: "created" | "updated" | "condition_changed" | "disposed" | "requested" | "approved" | "rejected" | "received";
    summary: string;
    changes?: Change[];
    reason?: string | null;
  }
) {
  await tx.insert(auditLog).values({
    at: new Date(),
    userId,
    entity: e.entity,
    entityId: e.entityId,
    patientId: null,
    action: e.action,
    summary: e.summary,
    changes: e.changes ?? [],
    reason: e.reason ?? null,
  });
}

/** The asset, locked for this transaction; refused when it is not on record. */
async function lockAsset(tx: Tx, id: number) {
  const row = await tx.select().from(asset).where(eq(asset.id, id)).for("update").then(first);
  if (!row) throw new Refused("That asset is not on record.");
  return row;
}

/** The asset's open transfer (requested or approved), if any. Read under the asset's lock. */
async function openTransferOf(tx: Tx, assetId: number) {
  return await tx
    .select()
    .from(assetTransfer)
    .where(and(eq(assetTransfer.assetId, assetId), inArray(assetTransfer.status, [...OPEN_TRANSFER_STATUSES])))
    .then(first);
}

async function departmentName(tx: Tx, id: number): Promise<string> {
  return (await tx.select({ name: department.name }).from(department).where(eq(department.id, id)).then(first))?.name ?? "Unknown department";
}

const assetLabel = (a: { assetTag: string; name: string }) => `${a.assetTag} ${a.name}`;

/* ════════════════════════════════════════════════════════════════════════════
 * ADD AND EDIT
 * ════════════════════════════════════════════════════════════════════════════ */

const ASSET_LABELS = {
  assetTag: "Asset tag",
  name: "Name",
  category: "Category",
  serialNo: "Serial number",
  department: "Department",
  location: "Location",
  purchaseDate: "Purchase date",
  cost: "Cost",
  vendor: "Vendor",
  warrantyEnd: "Warranty ends",
  amcEnd: "AMC ends",
  condition: "Condition",
  status: "Status",
};

type AssetInput = {
  assetTag: string;
  name: string;
  category: AssetCategory;
  serialNo: string | null;
  departmentId: number;
  location: string | null;
  purchaseDate: string | null;
  cost: number | null;
  vendor: string | null;
  warrantyEnd: string | null;
  amcEnd: string | null;
  condition: AssetCondition;
  status: AssetStatus;
};

/** The largest cost a record holds (the column is a 32-bit integer of whole rupees). */
const COST_MAX = 2_000_000_000;

function readAsset(fd: FormData): { ok: true; value: AssetInput } | { ok: false; error: string } {
  const assetTag = normaliseAssetTag(str(fd, "assetTag"));
  const name = oneLine(str(fd, "name"));
  const category = str(fd, "category");
  const departmentId = idOf(fd, "departmentId");
  const date = (key: string) => str(fd, key) || null;
  const purchaseDate = date("purchaseDate");
  const warrantyEnd = date("warrantyEnd");
  const amcEnd = date("amcEnd");
  const costRaw = str(fd, "cost").replace(/[,\s₹]/g, "");
  const condition = str(fd, "condition") || "good";
  const status = str(fd, "status") || "in_use";

  if (!name) return { ok: false, error: "Give the asset's name." };
  if (!assetTag) return { ok: false, error: "Give the asset tag, e.g. RFH-EQ-0001." };
  if (!/^[A-Z0-9][A-Z0-9\-/.]{0,39}$/.test(assetTag)) {
    return { ok: false, error: "The asset tag may hold only letters, digits, hyphens, slashes and dots (at most 40)." };
  }
  if (!isAssetCategory(category)) return { ok: false, error: "Choose the category." };
  if (!departmentId) return { ok: false, error: "Choose the department." };
  for (const [d, label] of [
    [purchaseDate, "purchase date"],
    [warrantyEnd, "warranty end date"],
    [amcEnd, "AMC end date"],
  ] as const) {
    if (d && !isIsoDate(d)) return { ok: false, error: `The ${label} is not a date.` };
  }
  let cost: number | null = null;
  if (costRaw) {
    if (!/^\d{1,10}$/.test(costRaw) || Number(costRaw) > COST_MAX) {
      return { ok: false, error: "Enter the cost in whole rupees, without paise (at most ₹2,00,00,00,000)." };
    }
    cost = Number(costRaw);
  }
  if (!isAssetCondition(condition)) return { ok: false, error: "Choose the condition." };
  if (!(EDITABLE_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Choose In use or In store." };
  return {
    ok: true,
    value: {
      assetTag,
      name,
      category,
      serialNo: oneLine(str(fd, "serialNo")) || null,
      departmentId,
      location: oneLine(str(fd, "location")) || null,
      purchaseDate,
      cost,
      vendor: oneLine(str(fd, "vendor")) || null,
      warrantyEnd,
      amcEnd,
      condition,
      status: status as AssetStatus,
    },
  };
}

/** What a refused form carries back to itself: its choices and dates, never free text. */
function carried(fd: FormData) {
  return {
    category: str(fd, "category") || undefined,
    departmentId: str(fd, "departmentId") || undefined,
    purchaseDate: str(fd, "purchaseDate") || undefined,
    warrantyEnd: str(fd, "warrantyEnd") || undefined,
    amcEnd: str(fd, "amcEnd") || undefined,
    status: str(fd, "status") || undefined,
    condition: str(fd, "condition") || undefined,
  };
}

/**
 * Add an asset, or edit one (a correction: every field but the condition,
 * which changes on the asset page with its own history, and a status of
 * Transferred or Disposed, which only their own steps set). Under the
 * asset's row lock:
 *
 *  - a disposed asset is never edited;
 *  - the department exists, and is active unless the asset already had it;
 *    it does not change while a transfer is open (the receipt moves it);
 *  - an asset on its way (Transferred) keeps that status;
 *  - the tag is used by no other asset (UNIQUE, stored upper case).
 */
export async function saveAsset(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  await requireAssets(me, "saveAsset");
  const id = idOf(fd, "id");
  const formPath = id ? `${assetPath(id)}/edit` : "/assets/new";
  const back = withParams(formPath, carried(fd));
  const read = readAsset(fd);
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const v = read.value;
  const sent = submissionOf(fd, "saveAsset", me.id);

  type Outcome = { kind: "saved"; id: number } | { kind: "unchanged"; id: number };
  let outcome: Outcome;
  try {
    outcome = await refusing(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const before = id ? await lockAsset(tx, id) : undefined;
        if (before?.status === "disposed") throw new Refused("A disposed asset is kept as it was when disposed. Nothing was changed.");

        const dept = await tx.select().from(department).where(eq(department.id, v.departmentId)).then(first);
        if (!dept) throw new Refused("Choose the department from the list.");
        if (!dept.active && before?.departmentId !== dept.id) {
          throw new Refused(`${dept.name} is inactive. Choose an active department, or make it active in Masters first.`);
        }
        if (before && before.departmentId !== v.departmentId && (await openTransferOf(tx, before.id))) {
          throw new Refused("This asset has an open transfer. Its department changes when the transfer is received, or after it is rejected.");
        }

        const clash = await tx.select({ id: asset.id, name: asset.name }).from(asset).where(eq(asset.assetTag, v.assetTag)).then(first);
        if (clash && clash.id !== id) throw new Refused(`Asset tag ${v.assetTag} is already ${clash.name}'s.`);

        // An edit never sets the condition (the asset page does), and keeps Transferred.
        const values = {
          assetTag: v.assetTag,
          name: v.name,
          category: v.category,
          serialNo: v.serialNo,
          departmentId: v.departmentId,
          location: v.location,
          purchaseDate: v.purchaseDate,
          cost: v.cost,
          vendor: v.vendor,
          warrantyEnd: v.warrantyEnd,
          amcEnd: v.amcEnd,
          condition: before ? before.condition : v.condition,
          status: before?.status === "transferred" ? before.status : v.status,
        };

        // Each version as the audit trail shows it: names and labels, not ids and codes.
        const shown = async (r: typeof values) => ({
          assetTag: r.assetTag,
          name: r.name,
          category: ASSET_CATEGORY_LABEL[r.category],
          serialNo: r.serialNo,
          department: r.departmentId === dept.id ? dept.name : await departmentName(tx, r.departmentId),
          location: r.location,
          purchaseDate: r.purchaseDate,
          cost: r.cost === null ? null : fmtRupees(r.cost),
          vendor: r.vendor,
          warrantyEnd: r.warrantyEnd,
          amcEnd: r.amcEnd,
          condition: ASSET_CONDITION_LABEL[r.condition],
          status: ASSET_STATUS_LABEL[r.status],
        });
        const after = await shown(values);

        if (before) {
          const changes = diffFields(await shown(before), after, ASSET_LABELS);
          if (changes.length === 0) return { kind: "unchanged", id: before.id };
          await claimSubmission(tx, sent);
          await tx.update(asset).set({ ...values, updatedAt: new Date() }).where(eq(asset.id, before.id));
          await audit(tx, me.id, {
            entity: "asset",
            entityId: before.id,
            action: "updated",
            summary: `Changed asset ${assetLabel(values)}`,
            changes,
          });
          return { kind: "saved", id: before.id };
        }
        await claimSubmission(tx, sent);
        const row = await tx
          .insert(asset)
          .values({ ...values, createdBy: me.id })
          .returning({ id: asset.id })
          .then(one);
        await audit(tx, me.id, {
          entity: "asset",
          entityId: row.id,
          action: "created",
          summary: `Added asset ${assetLabel(values)}, ${dept.name}`,
          changes: diffFields({}, after, ASSET_LABELS),
        });
        return { kind: "saved", id: row.id };
      })
    );
  } catch (e) {
    // Written by someone else between the check and the write.
    if (isUniqueViolation(e)) {
      await flash(`Asset tag ${v.assetTag} is already on another asset.`, "error");
      redirect(back);
    }
    throw e;
  }

  revalidatePath(LIST);
  revalidatePath(assetPath(outcome.id));
  if (outcome.kind === "unchanged") {
    await flash("Nothing was changed: the asset already reads like that.", "info");
    redirect(assetPath(outcome.id));
  }
  await flash(id ? "Asset saved." : `Asset ${v.assetTag} added.`);
  redirect(assetPath(outcome.id));
}

/* ════════════════════════════════════════════════════════════════════════════
 * CONDITION AND DISPOSAL
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Record a change of condition, with an optional note. Kept in
 * asset_condition_change (the asset page's condition history) and audited.
 * Not on a disposed asset, and only to a different condition.
 */
export async function changeAssetCondition(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  await requireAssets(me, "changeAssetCondition");
  const assetId = idOf(fd, "assetId");
  if (!assetId) redirect(LIST);
  const back = assetPath(assetId);
  const condition = str(fd, "condition");
  const note = oneLine(str(fd, "note")) || null;
  if (!isAssetCondition(condition)) {
    await flash("Choose the condition.", "error");
    redirect(back);
  }
  if (note && note.length > TEXT_MAX) {
    await flash(`Keep the note to ${TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "changeAssetCondition", me.id);

  await refusing(back, () =>
    db.transaction(async (tx) => {
      const a = await lockAsset(tx, assetId);
      if (a.status === "disposed") throw new Refused("A disposed asset's condition is kept as it was when disposed. Nothing was changed.");
      if (a.condition === condition) throw new Refused(`The asset is already recorded as ${ASSET_CONDITION_LABEL[condition]}. Nothing was changed.`);
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx.insert(assetConditionChange).values({
        assetId: a.id,
        fromCondition: a.condition,
        toCondition: condition,
        note,
        changedBy: me.id,
        changedAt: now,
      });
      await tx.update(asset).set({ condition, updatedAt: now }).where(eq(asset.id, a.id));
      await audit(tx, me.id, {
        entity: "asset",
        entityId: a.id,
        action: "condition_changed",
        summary: `Condition of ${assetLabel(a)}: ${ASSET_CONDITION_LABEL[condition]}`,
        changes: [{ field: "Condition", from: ASSET_CONDITION_LABEL[a.condition], to: ASSET_CONDITION_LABEL[condition] }],
        reason: note,
      });
    })
  );

  revalidatePath(LIST);
  revalidatePath(back);
  await flash(`Condition recorded: ${ASSET_CONDITION_LABEL[condition]}.`);
  redirect(back);
}

/**
 * Dispose of an asset, with a reason. Final: the asset keeps its record and
 * history, and is never edited or transferred again. Refused while a
 * transfer is open (it is decided or received first).
 */
export async function disposeAsset(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  await requireAssets(me, "disposeAsset");
  const assetId = idOf(fd, "assetId");
  if (!assetId) redirect(LIST);
  const back = assetPath(assetId);
  const reason = oneLine(str(fd, "reason"));
  if (!reason) {
    await flash("Give the reason for disposal. Nothing was changed.", "error");
    redirect(back);
  }
  if (reason.length > TEXT_MAX) {
    await flash(`Keep the reason to ${TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "disposeAsset", me.id);

  await refusing(back, () =>
    db.transaction(async (tx) => {
      const a = await lockAsset(tx, assetId);
      if (a.status === "disposed") throw new Refused("This asset was disposed already. Nothing was changed.");
      if (await openTransferOf(tx, a.id)) {
        throw new Refused("This asset has an open transfer. Have it rejected or received before disposing of the asset.");
      }
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx
        .update(asset)
        .set({ status: "disposed", disposedBy: me.id, disposedAt: now, disposalReason: reason, updatedAt: now })
        .where(eq(asset.id, a.id));
      await audit(tx, me.id, {
        entity: "asset",
        entityId: a.id,
        action: "disposed",
        summary: `Disposed of asset ${assetLabel(a)}`,
        changes: [{ field: "Status", from: ASSET_STATUS_LABEL[a.status], to: ASSET_STATUS_LABEL.disposed }],
        reason,
      });
    })
  );

  revalidatePath(LIST);
  revalidatePath(back);
  await flash("Asset disposed. Its record and history are kept.");
  redirect(back);
}

/* ════════════════════════════════════════════════════════════════════════════
 * TRANSFERS
 * ════════════════════════════════════════════════════════════════════════════ */

function refreshTransfer(assetId: number) {
  revalidatePath(LIST);
  revalidatePath(TRANSFERS);
  revalidatePath(assetPath(assetId));
}

/**
 * Request a transfer of an asset from its department to another, with a
 * reason. Under the asset's lock: not a disposed asset, no other open
 * transfer (and asset_transfer_open_uniq refuses a second one again), and
 * an active receiving department other than the asset's own.
 */
export async function requestAssetTransfer(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  await requireAssets(me, "requestAssetTransfer");
  const assetId = idOf(fd, "assetId");
  if (!assetId) redirect(TRANSFERS);
  const back = assetPath(assetId);
  const toDepartmentId = idOf(fd, "toDepartmentId");
  const reason = oneLine(str(fd, "reason"));
  if (!toDepartmentId) {
    await flash("Choose the department the asset goes to. Nothing was requested.", "error");
    redirect(back);
  }
  if (!reason) {
    await flash("Give the reason for the transfer. Nothing was requested.", "error");
    redirect(back);
  }
  if (reason.length > TEXT_MAX) {
    await flash(`Keep the reason to ${TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "requestAssetTransfer", me.id);

  let to = "";
  try {
    await refusing(back, () =>
      db.transaction(async (tx) => {
        const a = await lockAsset(tx, assetId);
        const refusal = transferRefusal(a, !!(await openTransferOf(tx, a.id)));
        if (refusal) throw new Refused(`${refusal} Nothing was requested.`);
        const dest = await tx.select().from(department).where(eq(department.id, toDepartmentId)).then(first);
        if (!dest) throw new Refused("Choose the receiving department from the list. Nothing was requested.");
        if (!dest.active) throw new Refused(`${dest.name} is inactive. Choose an active department. Nothing was requested.`);
        if (dest.id === a.departmentId) throw new Refused(`The asset is already in ${dest.name}. Choose another department.`);
        const from = await departmentName(tx, a.departmentId);
        await claimSubmission(tx, sent);
        const row = await tx
          .insert(assetTransfer)
          .values({
            assetId: a.id,
            fromDepartmentId: a.departmentId,
            toDepartmentId: dest.id,
            reason,
            requestedBy: me.id,
            requestedAt: new Date(),
          })
          .returning({ id: assetTransfer.id })
          .then(one);
        await audit(tx, me.id, {
          entity: "asset_transfer",
          entityId: row.id,
          action: "requested",
          summary: `Transfer of ${assetLabel(a)} requested: ${from} to ${dest.name}`,
          changes: [
            { field: "From", from: null, to: from },
            { field: "To", from: null, to: dest.name },
          ],
          reason,
        });
        to = dest.name;
      })
    );
  } catch (e) {
    if (isUniqueViolation(e)) {
      await flash("This asset already has an open transfer. It can have only one at a time. Nothing was requested.", "error");
      redirect(back);
    }
    throw e;
  }

  refreshTransfer(assetId);
  await flash(`Transfer to ${to} requested. It waits for the administrator or the head of ${to} to decide.`);
  redirect(back);
}

/**
 * Approve or reject a requested transfer, with a comment (required to
 * reject). The administrator, or a head of the receiving department who did
 * not request it (canDecideTransfer). Under the transfer's lock, then the
 * asset's: the UPDATE is guarded on status 'requested' and must change one
 * row. Approving marks the asset Transferred (on its way); rejecting leaves
 * the asset as it is.
 */
export async function decideAssetTransfer(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  await requireAssets(me, "decideAssetTransfer");
  const transferId = idOf(fd, "transferId");
  const assetId = idOf(fd, "assetId");
  if (!transferId || !assetId) redirect(TRANSFERS);
  const back = assetPath(assetId);
  const decision = str(fd, "decision");
  const comment = oneLine(str(fd, "comment")) || null;
  if (decision !== "approve" && decision !== "reject") {
    await flash("Choose Approve or Reject.", "error");
    redirect(back);
  }
  if (decision === "reject" && !comment) {
    await flash("Give a comment saying why the transfer is rejected. Nothing was changed.", "error");
    redirect(back);
  }
  if (comment && comment.length > TEXT_MAX) {
    await flash(`Keep the comment to ${TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "decideAssetTransfer", me.id);

  const approved = decision === "approve";
  let to = "";
  await refusing(back, () =>
    db.transaction(async (tx) => {
      const t = await tx.select().from(assetTransfer).where(eq(assetTransfer.id, transferId)).for("update").then(first);
      if (!t || t.assetId !== assetId) throw new Refused("That transfer is not on record.");
      if (t.status !== "requested") throw new Refused("This transfer was decided already. Nothing was changed.");
      const a = await lockAsset(tx, t.assetId);
      const heads = await headsOf(t.toDepartmentId, tx);
      const headUserIds = heads.flatMap((h) => (h.userId === null ? [] : [h.userId]));
      if (!canDecideTransfer(me, t, headUserIds)) {
        throw new Refused(
          t.requestedBy === me.id && headUserIds.includes(me.id)
            ? "You requested this transfer, so another approver decides it: the administrator."
            : "Only the administrator or the head of the receiving department decides this transfer."
        );
      }
      if (approved && a.status === "disposed") throw new Refused("The asset has been disposed of. Reject the transfer instead.");
      to = await departmentName(tx, t.toDepartmentId);
      await claimSubmission(tx, sent);
      const now = new Date();
      const done = await tx
        .update(assetTransfer)
        .set({ status: approved ? "approved" : "rejected", decidedBy: me.id, decidedAt: now, decisionComment: comment })
        .where(and(eq(assetTransfer.id, t.id), eq(assetTransfer.status, "requested")));
      if (done.rowCount !== 1) throw new Refused("This transfer was decided already. Nothing was changed.");
      const changes: Change[] = [{ field: "Transfer", from: "Requested", to: approved ? "Approved" : "Rejected" }];
      if (approved) {
        await tx.update(asset).set({ status: "transferred", updatedAt: now }).where(eq(asset.id, a.id));
        changes.push({ field: "Asset status", from: ASSET_STATUS_LABEL[a.status], to: ASSET_STATUS_LABEL.transferred });
      }
      await audit(tx, me.id, {
        entity: "asset_transfer",
        entityId: t.id,
        action: approved ? "approved" : "rejected",
        summary: `Transfer of ${assetLabel(a)} to ${to} ${approved ? "approved" : "rejected"}`,
        changes,
        reason: comment,
      });
    })
  );

  refreshTransfer(assetId);
  await flash(approved ? `Transfer approved. ${to} records it as received when the asset arrives.` : "Transfer rejected. The asset stays where it is.");
  redirect(back);
}

/**
 * Record an approved transfer as received: the asset moves to the receiving
 * department, In use or In store, at its new location (blank when not yet
 * placed). The administrator, or a login whose active staff record is in the
 * receiving department. Under the transfer's lock, then the asset's: the
 * asset must still be in the department the transfer left from, and the
 * UPDATE is guarded on status 'approved' and must change one row.
 */
export async function receiveAssetTransfer(fd: FormData): Promise<void> {
  const me = await authorize(["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"]);
  await requireAssets(me, "receiveAssetTransfer");
  const transferId = idOf(fd, "transferId");
  const assetId = idOf(fd, "assetId");
  if (!transferId || !assetId) redirect(TRANSFERS);
  const back = assetPath(assetId);
  const status = str(fd, "status");
  const location = oneLine(str(fd, "location")) || null;
  if (!(EDITABLE_STATUSES as readonly string[]).includes(status)) {
    await flash("Choose In use or In store.", "error");
    redirect(back);
  }
  if (location && location.length > 120) {
    await flash("Keep the location to 120 characters.", "error");
    redirect(back);
  }
  const newStatus = status as AssetStatus;
  const sent = submissionOf(fd, "receiveAssetTransfer", me.id);

  let to = "";
  await refusing(back, () =>
    db.transaction(async (tx) => {
      const t = await tx.select().from(assetTransfer).where(eq(assetTransfer.id, transferId)).for("update").then(first);
      if (!t || t.assetId !== assetId) throw new Refused("That transfer is not on record.");
      if (t.status === "received") throw new Refused("This transfer was received already. Nothing was changed.");
      if (t.status !== "approved") throw new Refused("Only an approved transfer is received. Nothing was changed.");
      const a = await lockAsset(tx, t.assetId);
      if (!canReceiveTransfer(me, t, await worksIn(me.id, t.toDepartmentId, tx))) {
        throw new Refused("Only the administrator or the receiving department's staff record the asset as received.");
      }
      if (a.departmentId !== t.fromDepartmentId || a.status === "disposed") {
        throw new Refused("The asset has changed since this transfer was approved. Nothing was changed; ask the administrator to look at it.");
      }
      const from = await departmentName(tx, t.fromDepartmentId);
      to = await departmentName(tx, t.toDepartmentId);
      await claimSubmission(tx, sent);
      const now = new Date();
      const done = await tx
        .update(assetTransfer)
        .set({ status: "received", receivedBy: me.id, receivedAt: now })
        .where(and(eq(assetTransfer.id, t.id), eq(assetTransfer.status, "approved")));
      if (done.rowCount !== 1) throw new Refused("This transfer was received already. Nothing was changed.");
      await tx
        .update(asset)
        .set({ departmentId: t.toDepartmentId, status: newStatus, location, updatedAt: now })
        .where(eq(asset.id, a.id));
      await audit(tx, me.id, {
        entity: "asset_transfer",
        entityId: t.id,
        action: "received",
        summary: `${assetLabel(a)} received in ${to} from ${from}`,
        changes: diffFields(
          { department: from, status: ASSET_STATUS_LABEL[a.status], location: a.location },
          { department: to, status: ASSET_STATUS_LABEL[newStatus], location },
          { department: "Department", status: "Asset status", location: "Location" }
        ),
      });
    })
  );

  refreshTransfer(assetId);
  await flash(`Received. The asset is now in ${to}.`);
  redirect(back);
}
