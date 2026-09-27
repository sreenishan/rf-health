import { and, asc, eq, isNull } from "drizzle-orm";
import type { db as DB } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { HOSPITAL, DEPARTMENTS, WARDS, PAYERS } from "@/lib/constants";
import { hashPassword } from "@/lib/passwords";
import { DEMO_PASSWORD, usernameFor } from "./credentials";

/**
 * Deterministic demo seed. No randomness — the presenter must see the same
 * hospital every time they reset (§6), and a bug that only reproduces on one
 * shuffle is not something worth debugging in a conference room.
 *
 * NOTE: this is the structural core. The full realism pass (60 patients,
 * 24 occupied beds, today's OPD queue, discharged billed encounters, ~50
 * services, and the volume behind every later HMIS module) lives in
 * `./demo-data` and is layered on top.
 */

export type Db = typeof DB;

/**
 * `photo` points at an initial-monogram avatar in `public/consultants/` — a teal
 * disc with the consultant's initials. Deliberately not a photograph: the client
 * drops real staff portraits in at the same paths and nothing else changes.
 */
export const CONSULTANTS = [
  { name: "Dr. Ramesh Varma", qualification: "MBBS, MD (General Medicine)", regNo: "SMC/48210", department: "General Medicine", photo: "/consultants/ramesh-varma.png" },
  { name: "Dr. Anitha Reddy", qualification: "MBBS, MD (General Medicine)", regNo: "SMC/51774", department: "General Medicine", photo: "/consultants/anitha-reddy.png" },
  { name: "Dr. Srinivas Rao", qualification: "MBBS, MS (Orthopaedics)", regNo: "SMC/44096", department: "Orthopaedics", photo: "/consultants/srinivas-rao.png" },
  { name: "Dr. Kiran Kumar", qualification: "MBBS, D.Ortho, DNB (Orthopaedics)", regNo: "SMC/56312", department: "Orthopaedics", photo: "/consultants/kiran-kumar.png" },
  { name: "Dr. Padmaja Nair", qualification: "MBBS, MS (Obstetrics & Gynaecology)", regNo: "SMC/42887", department: "Obstetrics & Gynaecology", photo: "/consultants/padmaja-nair.png" },
  { name: "Dr. Sunitha Rao", qualification: "MBBS, DGO, DNB (Obstetrics & Gynaecology)", regNo: "SMC/58003", department: "Obstetrics & Gynaecology", photo: "/consultants/sunitha-rao.png" },
  { name: "Dr. Venkat Prasad", qualification: "MBBS, MD (Paediatrics)", regNo: "SMC/47521", department: "Paediatrics", photo: "/consultants/venkat-prasad.png" },
  { name: "Dr. Lakshmi Devi", qualification: "MBBS, DCH, DNB (Paediatrics)", regNo: "SMC/59440", department: "Paediatrics", photo: "/consultants/lakshmi-devi.png" },
] as const;

/** Bed counts per ward — ~40 beds total across the four wards. */
export const WARD_BED_COUNTS: Record<string, { count: number; prefix: string }> = {
  "General Ward": { count: 16, prefix: "G" },
  "Semi-Private": { count: 12, prefix: "SP" },
  Private: { count: 8, prefix: "P" },
  ICU: { count: 6, prefix: "ICU" },
};

export async function runSeed(db: Db): Promise<void> {
  // ── Hospital profile ────────────────────────────────────────────────────
  db.insert(s.hospitalProfile)
    .values({
      name: HOSPITAL.name,
      address: HOSPITAL.address,
      phone: HOSPITAL.phone,
      email: HOSPITAL.email,
      logoUrl: HOSPITAL.logoUrl,
      regNo: HOSPITAL.regNo,
      gstin: HOSPITAL.gstin,
    })
    .run();

  // ── Consultants ─────────────────────────────────────────────────────────
  db.insert(s.consultant)
    .values(
      CONSULTANTS.map((c) => ({
        name: c.name,
        qualification: c.qualification,
        regNo: c.regNo,
        department: c.department,
        photoUrl: c.photo,
      }))
    )
    .run();
  const consultants = db.select().from(s.consultant).all();
  const docByDept = (dept: string) => consultants.find((c) => c.department === dept)!;

  // ── Logins (usernames and passwords are set by ensureCredentials) ─────────
  db.insert(s.appUser)
    .values([
      { name: "Sujatha Kumari", role: "front_desk", consultantId: null },
      { name: CONSULTANTS[0].name, role: "doctor", consultantId: docByDept("General Medicine").id },
      { name: "Sr. Mary Thomas", role: "nurse", consultantId: null },
      { name: "Ravi Teja", role: "billing", consultantId: null },
      { name: "Kavitha Suresh", role: "lab", consultantId: null },
      { name: "Arjun Nair", role: "radiology", consultantId: null },
      { name: "Deepak Hegde", role: "pharmacy", consultantId: null },
      { name: "Meera Krishnan", role: "insurance", consultantId: null },
      { name: "Priya Menon", role: "mrd", consultantId: null },
      { name: "Hospital Administrator", role: "admin", consultantId: null },
    ])
    .run();
  ensureCredentials(db);

  // ── Wards and beds ──────────────────────────────────────────────────────
  db.insert(s.ward)
    .values(WARDS.map((w) => ({ name: w.name, roomType: w.roomType, dailyRate: w.dailyRate })))
    .run();
  const wards = db.select().from(s.ward).all();

  for (const w of wards) {
    const cfg = WARD_BED_COUNTS[w.name];
    if (!cfg) continue;
    db.insert(s.bed)
      .values(
        Array.from({ length: cfg.count }, (_, i) => ({
          wardId: w.id,
          bedNumber: `${cfg.prefix}-${String(i + 1).padStart(2, "0")}`,
          status: "vacant" as const,
        }))
      )
      .run();
  }

  // ── Payers ──────────────────────────────────────────────────────────────
  db.insert(s.payer)
    .values(
      PAYERS.map((p) => ({
        name: p.name,
        type: p.type,
        copayPercent: p.copayPercent,
        coveredRoomRate: p.coveredRoomRate,
      }))
    )
    .run();

  // ── Volume + realism pass ───────────────────────────────────────────────
  const { seedDemoData } = await import("./demo-data");
  await seedDemoData(db);

  seedBedStates(db);
}

/**
 * A ward is never only "vacant" and "occupied": one bed is being turned round
 * after a discharge, one is out of service, and one is held for a patient
 * whose admission has been advised. Private beds are left alone so the
 * walkthrough always has a vacant Private bed to admit into.
 */
function seedBedStates(db: Db): void {
  const now = new Date();
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

  const wards = db.select().from(s.ward).all();
  const held = new Set(
    db
      .select({ bedId: s.bedOccupancy.bedId })
      .from(s.bedOccupancy)
      .where(isNull(s.bedOccupancy.toTs))
      .all()
      .map((o) => o.bedId)
  );
  const freeIn = (wardName: string) => {
    const w = wards.find((x) => x.name === wardName);
    if (!w) return [];
    return db
      .select()
      .from(s.bed)
      .where(and(eq(s.bed.wardId, w.id), eq(s.bed.status, "vacant")))
      .orderBy(asc(s.bed.id))
      .all()
      .filter((b) => !held.has(b.id));
  };

  const general = freeIn("General Ward");
  const semi = freeIn("Semi-Private");

  if (general[0]) {
    db.update(s.bed).set({ status: "cleaning", statusSince: minutesAgo(35) }).where(eq(s.bed.id, general[0].id)).run();
  }
  if (semi[0]) {
    db.update(s.bed)
      .set({ status: "maintenance", statusNote: "Electrical or call-bell fault", statusSince: minutesAgo(26 * 60) })
      .where(eq(s.bed.id, semi[0].id))
      .run();
  }

  const request = db
    .select({ id: s.encounter.id })
    .from(s.encounter)
    .where(eq(s.encounter.status, "admission_advised"))
    .orderBy(asc(s.encounter.startedAt))
    .get();
  if (request && general[1]) {
    db.update(s.bed)
      .set({ status: "reserved", reservedEncounterId: request.id, statusSince: minutesAgo(20) })
      .where(eq(s.bed.id, general[1].id))
      .run();
  }
}

export { DEPARTMENTS };

/**
 * Give every login without one a username and the demo password. Runs after
 * seeding, and on start-up for a database created before sign-in existed.
 */
export function ensureCredentials(db: Db): void {
  const users = db.select().from(s.appUser).all();
  const taken = new Set(users.map((u) => u.username).filter(Boolean));
  for (const u of users) {
    if (u.username && u.passwordHash) continue;
    let username = u.username ?? usernameFor(u.name, u.role);
    for (let i = 2; !u.username && taken.has(username); i += 1) username = `${usernameFor(u.name, u.role)}${i}`;
    taken.add(username);
    db.update(s.appUser)
      .set({ username, passwordHash: u.passwordHash ?? hashPassword(DEMO_PASSWORD) })
      .where(eq(s.appUser.id, u.id))
      .run();
  }
}
