import type { Tone } from "@/components/ui/badge";
import { ASSET_CATEGORIES, ASSET_CONDITIONS, ASSET_STATUSES, ASSET_TRANSFER_STATUSES } from "@/lib/db/schema";
import { isIsoDate } from "@/lib/staff";

/**
 * Equipment and asset inventory, with asset transfer (hospital feedback step
 * 5b, owner approval 18 Nov 2026, step 5 design note section 1). Pure rules
 * with no server imports: the actions ask them under their locks, the screens
 * ask them to draw the lists, flags and buttons.
 */

export { ASSET_CATEGORIES, ASSET_CONDITIONS, ASSET_STATUSES, ASSET_TRANSFER_STATUSES };
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];
export type AssetCondition = (typeof ASSET_CONDITIONS)[number];
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export type AssetTransferStatus = (typeof ASSET_TRANSFER_STATUSES)[number];

export const ASSET_CATEGORY_LABEL: Record<AssetCategory, string> = {
  medical_equipment: "Medical equipment",
  it: "IT",
  furniture: "Furniture",
  vehicle: "Vehicle",
  other: "Other",
};

export const ASSET_CONDITION_LABEL: Record<AssetCondition, string> = {
  good: "Good",
  needs_repair: "Needs repair",
  under_repair: "Under repair",
  condemned: "Condemned",
};

export const ASSET_CONDITION_TONE: Record<AssetCondition, Tone> = {
  good: "ok",
  needs_repair: "critical",
  under_repair: "warn",
  condemned: "neutral",
};

export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = {
  in_use: "In use",
  in_store: "In store",
  transferred: "Transferred",
  disposed: "Disposed",
};

export const ASSET_STATUS_TONE: Record<AssetStatus, Tone> = {
  in_use: "ok",
  in_store: "info",
  transferred: "warn",
  disposed: "neutral",
};

export const TRANSFER_STATUS_LABEL: Record<AssetTransferStatus, string> = {
  requested: "Requested",
  approved: "Approved, awaiting receipt",
  rejected: "Rejected",
  received: "Received",
};

export const TRANSFER_STATUS_TONE: Record<AssetTransferStatus, Tone> = {
  requested: "warn",
  approved: "info",
  rejected: "neutral",
  received: "done",
};

export function isAssetCategory(v: string): v is AssetCategory {
  return (ASSET_CATEGORIES as readonly string[]).includes(v);
}
export function isAssetCondition(v: string): v is AssetCondition {
  return (ASSET_CONDITIONS as readonly string[]).includes(v);
}
export function isAssetStatus(v: string): v is AssetStatus {
  return (ASSET_STATUSES as readonly string[]).includes(v);
}
export function isTransferStatus(v: string): v is AssetTransferStatus {
  return (ASSET_TRANSFER_STATUSES as readonly string[]).includes(v);
}

/** Requested and approved transfers are open: one per asset (asset_transfer_open_uniq). */
export const OPEN_TRANSFER_STATUSES: readonly AssetTransferStatus[] = ["requested", "approved"];

export function isOpenTransfer(status: string): boolean {
  return (OPEN_TRANSFER_STATUSES as readonly string[]).includes(status);
}

/** The statuses an Add or Edit form may set. Transferred is the transfer steps', Disposed the Dispose form's. */
export const EDITABLE_STATUSES: readonly AssetStatus[] = ["in_use", "in_store"];

/** An asset tag as stored: inner spaces removed, upper case ("rfh-eq-1" is RFH-EQ-1). */
export function normaliseAssetTag(v: string): string {
  return v.replace(/\s+/g, "").toUpperCase();
}

/** The tag prefix suggested for each category: RFH-EQ-0001, RFH-IT-0001 and so on. */
export const ASSET_TAG_PREFIX: Record<AssetCategory, string> = {
  medical_equipment: "RFH-EQ",
  it: "RFH-IT",
  furniture: "RFH-FN",
  vehicle: "RFH-VH",
  other: "RFH-OT",
};

/** "₹1,25,000" from whole rupees, Indian grouping; "Not recorded" when unknown. */
export function fmtRupees(n: number | null | undefined): string {
  if (n === null || n === undefined) return "Not recorded";
  return `₹${n.toLocaleString("en-IN")}`;
}

/** Days from `today` to `date` (both YYYY-MM-DD): 0 today, negative when past, null when not a date. */
export function daysUntil(date: string | null | undefined, today: string): number | null {
  if (!date || !isIsoDate(date) || !isIsoDate(today)) return null;
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** The YYYY-MM-DD `n` days after `date` (a YYYY-MM-DD). */
export function addIsoDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** How far ahead the list flags a warranty or AMC ending (design note: 30 days). */
export const ENDING_WITHIN_DAYS = 30;

/** Ends today or within the next ENDING_WITHIN_DAYS days. */
export function endsSoon(date: string | null | undefined, today: string): boolean {
  const d = daysUntil(date, today);
  return d !== null && d >= 0 && d <= ENDING_WITHIN_DAYS;
}

export type AssetFlag = { key: "warranty" | "amc" | "repair"; text: string; tone: Tone };

/**
 * What the Assets list flags on an asset still held (not disposed): a
 * warranty or AMC ending within 30 days, and an asset needing repair.
 */
export function assetFlags(
  a: { status: string; condition: string; warrantyEnd: string | null; amcEnd: string | null },
  today: string
): AssetFlag[] {
  if (a.status === "disposed") return [];
  const flags: AssetFlag[] = [];
  const when = (d: number) => (d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`);
  const w = daysUntil(a.warrantyEnd, today);
  if (w !== null && endsSoon(a.warrantyEnd, today)) flags.push({ key: "warranty", text: `Warranty ends ${when(w)}`, tone: "warn" });
  const m = daysUntil(a.amcEnd, today);
  if (m !== null && endsSoon(a.amcEnd, today)) flags.push({ key: "amc", text: `AMC ends ${when(m)}`, tone: "warn" });
  if (a.condition === "needs_repair") flags.push({ key: "repair", text: "Needs repair", tone: "critical" });
  return flags;
}

/**
 * The head of a department (owner to confirm; step 5b): an active staff
 * member of that department whose manager is not an active member of the
 * same department (or who has no manager). This reads the reporting lines
 * the administrator already keeps (step 5a), so no new field is needed: the
 * Nursing Superintendent heads Nursing (she reports to the Hospital
 * Administrator), the OT Nurse In-charge heads OT (she reports to the
 * Nursing Superintendent, in Nursing). A department may have more than one
 * head when more than one person sits at its top; each may decide.
 */
export function departmentHeads<T extends { id: number; departmentId: number; status: string; reportsTo: number | null }>(
  members: readonly T[],
  departmentId: number
): T[] {
  const active = members.filter((m) => m.departmentId === departmentId && m.status === "active");
  const inside = new Set(active.map((m) => m.id));
  return active.filter((m) => m.reportsTo === null || !inside.has(m.reportsTo));
}

/**
 * May this login approve or reject a requested transfer? The administrator;
 * or a head of the receiving department (headUserIds: the logins linked to
 * those heads) who did not request it themselves.
 */
export function canDecideTransfer(
  user: { id: number; role: string },
  transfer: { status: string; requestedBy: number },
  headUserIds: readonly number[]
): boolean {
  if (transfer.status !== "requested") return false;
  if (user.role === "admin") return true;
  return headUserIds.includes(user.id) && transfer.requestedBy !== user.id;
}

/**
 * May this login record an approved transfer as received? The administrator;
 * or a login whose active staff record is in the receiving department
 * (`inReceivingDepartment`).
 */
export function canReceiveTransfer(
  user: { role: string },
  transfer: { status: string },
  inReceivingDepartment: boolean
): boolean {
  if (transfer.status !== "approved") return false;
  return user.role === "admin" || inReceivingDepartment;
}

/** Why this asset cannot be transferred now, or null when it can. */
export function transferRefusal(a: { status: string }, openTransfer: boolean): string | null {
  if (a.status === "disposed") return "A disposed asset cannot be transferred.";
  if (openTransfer) return "This asset already has an open transfer. It can have only one at a time.";
  return null;
}
