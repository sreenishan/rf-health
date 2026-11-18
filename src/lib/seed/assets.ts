import { eq, inArray } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { addDays, isoDate } from "@/lib/scheduling";
import { ASSET_CATEGORY_LABEL, ASSET_CONDITION_LABEL, ASSET_STATUS_LABEL, fmtRupees } from "@/lib/assets";
import type { Db } from "./index";

/**
 * Demo assets (hospital feedback step 5b, migration 0026). Runs after the
 * administration foundation (departments, staff, logins). Every name and
 * serial number is fictional.
 *
 *  - 26 assets across the six departments: medical equipment, IT, furniture,
 *    a vehicle and other items. Warranty and AMC dates are set from the day
 *    of the reset, so a few always end within 30 days (five are flagged on
 *    the list); one infusion pump Needs repair, an autoclave is Under repair,
 *    a spare laptop is In store, and an old desktop has been Disposed (with
 *    its reason).
 *  - One completed transfer: a wheelchair from Housekeeping to Nursing,
 *    requested and received by the ICU sister, approved by the Hospital
 *    Administrator. One pending transfer: a vaccine refrigerator from
 *    Nursing to Pharmacy, waiting for a decision.
 *  - The Assets module granted to two logins that are not their role's first
 *    (the ICU sister, a nurse, and a pharmacist), so each role's first login
 *    keeps its menu as before. Assets is not Payroll: a clinical role may
 *    hold it.
 *
 * Written as the actions write them, audit rows included (created, condition
 * changed, disposed, each transfer step). A login or department missing from
 * this database leaves its rows out, never invented.
 */

type Dept = "Administration" | "Nursing" | "Pharmacy" | "OT" | "Housekeeping" | "Accounts";

type SeedAsset = {
  tag: string;
  name: string;
  category: (typeof s.ASSET_CATEGORIES)[number];
  dept: Dept;
  location?: string;
  serial?: string;
  purchased?: string;
  cost?: number;
  vendor?: string;
  /** Days from the reset to the warranty's end (negative: ended). */
  warrantyIn?: number;
  /** Days from the reset to the AMC's end. */
  amcIn?: number;
  condition?: (typeof s.ASSET_CONDITIONS)[number];
  status?: "in_use" | "in_store";
};

const ASSETS: SeedAsset[] = [
  // Nursing
  { tag: "RFH-EQ-0001", name: "Multipara patient monitor", category: "medical_equipment", dept: "Nursing", location: "ICU bed 1", serial: "MPM-7Q31045", purchased: "2023-12-04", cost: 285000, vendor: "Medisys Biomedical, Bengaluru", warrantyIn: 12, amcIn: 380 },
  { tag: "RFH-EQ-0002", name: "Multipara patient monitor", category: "medical_equipment", dept: "Nursing", location: "ICU bed 2", serial: "MPM-7Q31046", purchased: "2021-03-18", cost: 262000, vendor: "Medisys Biomedical, Bengaluru", warrantyIn: -620, amcIn: 25 },
  { tag: "RFH-EQ-0003", name: "Defibrillator with AED mode", category: "medical_equipment", dept: "Nursing", location: "ICU crash cart", serial: "DF-220981", purchased: "2022-07-11", cost: 340000, vendor: "Cardiac Care Systems, Pune", warrantyIn: 230, amcIn: 230 },
  { tag: "RFH-EQ-0004", name: "Infusion pump", category: "medical_equipment", dept: "Nursing", location: "General Ward, nurses' station", serial: "IP-55120", purchased: "2022-01-20", cost: 68000, vendor: "Medisys Biomedical, Bengaluru", warrantyIn: -300, amcIn: 140, condition: "needs_repair" },
  { tag: "RFH-EQ-0005", name: "Suction apparatus", category: "medical_equipment", dept: "Nursing", location: "General Ward", serial: "SU-30418", purchased: "2020-09-02", cost: 24500, vendor: "Surgicare Traders, Mysuru", warrantyIn: -1500 },
  { tag: "RFH-EQ-0006", name: "Wheelchair, folding", category: "medical_equipment", dept: "Housekeeping", location: "Ground floor lobby", purchased: "2024-02-15", cost: 9800, vendor: "Surgicare Traders, Mysuru", warrantyIn: 90 },
  { tag: "RFH-EQ-0014", name: "Vaccine refrigerator", category: "medical_equipment", dept: "Nursing", location: "General Ward, treatment room", serial: "VR-2290", purchased: "2023-05-30", cost: 74000, vendor: "Coldchain Medical, Chennai", warrantyIn: 190 },
  { tag: "RFH-FN-0001", name: "ICU bed, motorised", category: "furniture", dept: "Nursing", location: "ICU bed 3", serial: "ICB-1187", purchased: "2022-07-11", cost: 145000, vendor: "Hospital Furniture Works, Hubballi", warrantyIn: 40 },
  // OT
  { tag: "RFH-EQ-0007", name: "Anaesthesia workstation", category: "medical_equipment", dept: "OT", location: "OT 1", serial: "AW-90233", purchased: "2021-11-08", cost: 1250000, vendor: "Medisys Biomedical, Bengaluru", warrantyIn: -380, amcIn: 18 },
  { tag: "RFH-EQ-0008", name: "Electrosurgical unit (cautery)", category: "medical_equipment", dept: "OT", location: "OT 1", serial: "ESU-4410", purchased: "2022-04-25", cost: 310000, vendor: "Surgicare Traders, Mysuru", amcIn: 160 },
  { tag: "RFH-EQ-0009", name: "Operating table, hydraulic", category: "medical_equipment", dept: "OT", location: "OT 2", serial: "OTB-6612", purchased: "2019-06-14", cost: 420000, vendor: "Hospital Furniture Works, Hubballi", amcIn: 70 },
  { tag: "RFH-EQ-0010", name: "Horizontal autoclave", category: "medical_equipment", dept: "OT", location: "CSSD", serial: "AC-1309", purchased: "2018-10-01", cost: 560000, vendor: "Sterilux Engineering, Coimbatore", amcIn: 120, condition: "under_repair" },
  { tag: "RFH-EQ-0011", name: "LED operating light", category: "medical_equipment", dept: "OT", location: "OT 2", serial: "OL-5521", purchased: "2023-01-09", cost: 380000, vendor: "Surgicare Traders, Mysuru", warrantyIn: 55 },
  // Pharmacy
  { tag: "RFH-EQ-0012", name: "Pharmaceutical refrigerator", category: "medical_equipment", dept: "Pharmacy", location: "Main store", serial: "PR-7744", purchased: "2022-08-16", cost: 92000, vendor: "Coldchain Medical, Chennai", warrantyIn: -90, amcIn: 260 },
  { tag: "RFH-IT-0001", name: "Desktop computer", category: "it", dept: "Pharmacy", location: "Dispensing counter", serial: "DT-PH-0192", purchased: "2023-06-21", cost: 48500, vendor: "Deccan Computers, Mysuru", warrantyIn: 210 },
  { tag: "RFH-IT-0002", name: "Barcode label printer", category: "it", dept: "Pharmacy", location: "Dispensing counter", serial: "BLP-33019", purchased: "2023-12-11", cost: 21500, vendor: "Deccan Computers, Mysuru", warrantyIn: 8 },
  { tag: "RFH-FN-0002", name: "Medicine rack, steel, six shelves", category: "furniture", dept: "Pharmacy", location: "Main store", purchased: "2019-02-05", cost: 14000, vendor: "Hospital Furniture Works, Hubballi" },
  // Administration
  { tag: "RFH-IT-0003", name: "Desktop computer", category: "it", dept: "Administration", location: "Front office, counter 1", serial: "DT-FO-0144", purchased: "2023-06-21", cost: 48500, vendor: "Deccan Computers, Mysuru", warrantyIn: 210 },
  { tag: "RFH-IT-0004", name: "Laser printer", category: "it", dept: "Administration", location: "Front office", serial: "LP-88120", purchased: "2022-03-03", cost: 18900, vendor: "Deccan Computers, Mysuru", warrantyIn: -260 },
  { tag: "RFH-IT-0005", name: "Network server", category: "it", dept: "Administration", location: "Server room", serial: "SRV-20931", purchased: "2021-08-30", cost: 385000, vendor: "Deccan Computers, Mysuru", warrantyIn: -450, amcIn: 29 },
  { tag: "RFH-VH-0001", name: "Ambulance (patient transport)", category: "vehicle", dept: "Administration", location: "Ambulance bay", serial: "KA-09-AB-4127", purchased: "2020-01-17", cost: 1650000, vendor: "Mysuru Auto Body Builders", amcIn: 95 },
  { tag: "RFH-IT-0006", name: "Desktop computer (old)", category: "it", dept: "Administration", location: "Records room", serial: "DT-OLD-0007", purchased: "2014-05-12", cost: 32000, vendor: "Deccan Computers, Mysuru", condition: "condemned" },
  // Housekeeping
  { tag: "RFH-OT-0001", name: "Floor scrubbing machine", category: "other", dept: "Housekeeping", location: "Housekeeping store", serial: "FS-6620", purchased: "2021-12-01", cost: 115000, vendor: "CleanTech Equipments, Bengaluru", amcIn: 200 },
  { tag: "RFH-OT-0002", name: "Industrial washing machine", category: "other", dept: "Housekeeping", location: "Laundry", serial: "WM-11873", purchased: "2020-07-07", cost: 275000, vendor: "CleanTech Equipments, Bengaluru", amcIn: 310 },
  // Accounts
  { tag: "RFH-IT-0007", name: "Desktop computer", category: "it", dept: "Accounts", location: "Billing counter", serial: "DT-AC-0155", purchased: "2023-06-21", cost: 48500, vendor: "Deccan Computers, Mysuru", warrantyIn: 210 },
  { tag: "RFH-IT-0008", name: "Laptop (spare)", category: "it", dept: "Accounts", location: "Accounts office cupboard", serial: "LT-77302", purchased: "2024-04-02", cost: 62000, vendor: "Deccan Computers, Mysuru", warrantyIn: 140, status: "in_store" },
];

const DAY = 24 * 60 * 60 * 1000;

export async function seedAssets(db: Db, now: Date): Promise<void> {
  const deptId = new Map((await db.select().from(s.department)).map((d) => [d.name, d.id]));
  const users = await db
    .select({ id: s.appUser.id, name: s.appUser.name, role: s.appUser.role })
    .from(s.appUser)
    .where(inArray(s.appUser.name, ["Hospital Administrator", "Sr. Grace D'Souza", "Imran Qureshi"]));
  const named = new Map(users.map((u) => [u.name, u]));
  const admin = named.get("Hospital Administrator");
  if (!admin) return;
  const grace = named.get("Sr. Grace D'Souza");
  const imran = named.get("Imran Qureshi");
  const at = (daysAgo: number, hour = 10) => {
    const d = new Date(now.getTime() - daysAgo * DAY);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const dateIn = (days: number | undefined) => (days === undefined ? null : isoDate(addDays(now, days)));
  const audit = (row: Omit<typeof s.auditLog.$inferInsert, "patientId">) => db.insert(s.auditLog).values({ ...row, patientId: null });

  // ── Module grants: Assets to the ICU sister and a pharmacist ──────────────
  for (const u of [grace, imran]) {
    if (!u || u.role === "admin") continue;
    await db.insert(s.moduleAccessGrant).values({
      userId: u.id,
      module: "assets",
      granteeRole: u.role,
      grantedBy: admin.id,
      grantedAt: at(8, 9),
    });
  }

  // ── Assets, each with its "created" audit row ─────────────────────────────
  const registered = at(45, 11);
  const assetId = new Map<string, number>();
  for (const a of ASSETS) {
    const dept = deptId.get(a.dept);
    if (!dept) continue;
    const [row] = await db
      .insert(s.asset)
      .values({
        assetTag: a.tag,
        name: a.name,
        category: a.category,
        serialNo: a.serial ?? null,
        departmentId: dept,
        location: a.location ?? null,
        purchaseDate: a.purchased ?? null,
        cost: a.cost ?? null,
        vendor: a.vendor ?? null,
        warrantyEnd: dateIn(a.warrantyIn),
        amcEnd: dateIn(a.amcIn),
        // Created Good; the changes below are recorded as the actions record them.
        condition: "good",
        status: a.status ?? "in_use",
        createdBy: admin.id,
        createdAt: registered,
        updatedAt: registered,
      })
      .onConflictDoNothing()
      .returning({ id: s.asset.id });
    if (!row) continue;
    assetId.set(a.tag, row.id);
    await audit({
      at: registered,
      userId: admin.id,
      entity: "asset",
      entityId: row.id,
      action: "created",
      summary: `Added asset ${a.tag} ${a.name}, ${a.dept}`,
      changes: [
        { field: "Asset tag", from: null, to: a.tag },
        { field: "Name", from: null, to: a.name },
        { field: "Category", from: null, to: ASSET_CATEGORY_LABEL[a.category] },
        { field: "Department", from: null, to: a.dept },
        ...(a.cost !== undefined ? [{ field: "Cost", from: null, to: fmtRupees(a.cost) }] : []),
        { field: "Condition", from: null, to: ASSET_CONDITION_LABEL.good },
        { field: "Status", from: null, to: ASSET_STATUS_LABEL[a.status ?? "in_use"] },
      ],
      reason: null,
    });
  }

  // ── Condition changes (Needs repair, Under repair, Condemned) ─────────────
  const conditionChanges: { tag: string; to: (typeof s.ASSET_CONDITIONS)[number]; daysAgo: number; by: number | undefined; note: string }[] = [
    { tag: "RFH-EQ-0004", to: "needs_repair", daysAgo: 3, by: grace?.id, note: "Occlusion alarm sounds with the line clear. Biomedical engineer informed." },
    { tag: "RFH-EQ-0010", to: "under_repair", daysAgo: 10, by: admin.id, note: "Door gasket leaking. The vendor's engineer has taken the controller board for repair." },
    { tag: "RFH-IT-0006", to: "condemned", daysAgo: 16, by: admin.id, note: "Motherboard failed; parts no longer made." },
  ];
  for (const c of conditionChanges) {
    const id = assetId.get(c.tag);
    if (!id || !c.by) continue;
    const when = at(c.daysAgo);
    await db.insert(s.assetConditionChange).values({ assetId: id, fromCondition: "good", toCondition: c.to, note: c.note, changedBy: c.by, changedAt: when });
    await db.update(s.asset).set({ condition: c.to, updatedAt: when }).where(eq(s.asset.id, id));
    const a = ASSETS.find((x) => x.tag === c.tag)!;
    await audit({
      at: when,
      userId: c.by,
      entity: "asset",
      entityId: id,
      action: "condition_changed",
      summary: `Condition of ${a.tag} ${a.name}: ${ASSET_CONDITION_LABEL[c.to]}`,
      changes: [{ field: "Condition", from: ASSET_CONDITION_LABEL.good, to: ASSET_CONDITION_LABEL[c.to] }],
      reason: c.note,
    });
  }

  // ── One disposal: the condemned old desktop ───────────────────────────────
  const oldPc = assetId.get("RFH-IT-0006");
  if (oldPc) {
    const when = at(15, 15);
    const reason = "Beyond economical repair. Handed to an authorised e-waste recycler; hard disk destroyed first.";
    await db
      .update(s.asset)
      .set({ status: "disposed", disposedBy: admin.id, disposedAt: when, disposalReason: reason, updatedAt: when })
      .where(eq(s.asset.id, oldPc));
    await audit({
      at: when,
      userId: admin.id,
      entity: "asset",
      entityId: oldPc,
      action: "disposed",
      summary: "Disposed of asset RFH-IT-0006 Desktop computer (old)",
      changes: [{ field: "Status", from: ASSET_STATUS_LABEL.in_use, to: ASSET_STATUS_LABEL.disposed }],
      reason,
    });
  }

  // ── A completed transfer: the wheelchair, Housekeeping to Nursing ─────────
  const chair = assetId.get("RFH-EQ-0006");
  const housekeeping = deptId.get("Housekeeping");
  const nursing = deptId.get("Nursing");
  const pharmacy = deptId.get("Pharmacy");
  if (chair && housekeeping && nursing && grace) {
    const requested = at(20, 9);
    const decided = at(19, 12);
    const received = at(18, 16);
    const reason = "The ICU needs its own wheelchair for moving patients to imaging.";
    const comment = "Approved. Housekeeping keeps two more in the lobby.";
    const location = "ICU entrance";
    const [t] = await db
      .insert(s.assetTransfer)
      .values({
        assetId: chair,
        fromDepartmentId: housekeeping,
        toDepartmentId: nursing,
        reason,
        status: "received",
        requestedBy: grace.id,
        requestedAt: requested,
        decidedBy: admin.id,
        decidedAt: decided,
        decisionComment: comment,
        receivedBy: grace.id,
        receivedAt: received,
      })
      .returning({ id: s.assetTransfer.id });
    await db.update(s.asset).set({ departmentId: nursing, location, status: "in_use", updatedAt: received }).where(eq(s.asset.id, chair));
    const label = "RFH-EQ-0006 Wheelchair, folding";
    await audit({ at: requested, userId: grace.id, entity: "asset_transfer", entityId: t.id, action: "requested", summary: `Transfer of ${label} requested: Housekeeping to Nursing`, changes: [{ field: "From", from: null, to: "Housekeeping" }, { field: "To", from: null, to: "Nursing" }], reason });
    await audit({ at: decided, userId: admin.id, entity: "asset_transfer", entityId: t.id, action: "approved", summary: `Transfer of ${label} to Nursing approved`, changes: [{ field: "Transfer", from: "Requested", to: "Approved" }, { field: "Asset status", from: ASSET_STATUS_LABEL.in_use, to: ASSET_STATUS_LABEL.transferred }], reason: comment });
    await audit({ at: received, userId: grace.id, entity: "asset_transfer", entityId: t.id, action: "received", summary: `${label} received in Nursing from Housekeeping`, changes: [{ field: "Department", from: "Housekeeping", to: "Nursing" }, { field: "Asset status", from: ASSET_STATUS_LABEL.transferred, to: ASSET_STATUS_LABEL.in_use }, { field: "Location", from: "Ground floor lobby", to: location }], reason: null });
  }

  // ── A pending transfer: the vaccine refrigerator, Nursing to Pharmacy ─────
  const fridge = assetId.get("RFH-EQ-0014");
  if (fridge && nursing && pharmacy && grace) {
    const requested = at(1, 11);
    const reason = "Vaccines are to be stored centrally in Pharmacy, with the temperature log kept there.";
    const [t] = await db
      .insert(s.assetTransfer)
      .values({ assetId: fridge, fromDepartmentId: nursing, toDepartmentId: pharmacy, reason, status: "requested", requestedBy: grace.id, requestedAt: requested })
      .returning({ id: s.assetTransfer.id });
    await audit({ at: requested, userId: grace.id, entity: "asset_transfer", entityId: t.id, action: "requested", summary: "Transfer of RFH-EQ-0014 Vaccine refrigerator requested: Nursing to Pharmacy", changes: [{ field: "From", from: null, to: "Nursing" }, { field: "To", from: null, to: "Pharmacy" }], reason });
  }
}
