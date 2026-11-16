import { asc, eq, sql } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { formatUhid } from "@/lib/numbering";
import { NOTE_MODE_KEY } from "@/lib/templates/payload";
import type { Db } from "./index";

/**
 * The eye clinic's demo data (Specialty EMR Phase 3). All fictional: four
 * patients, three of them booked into today's Ophthalmology OPD (one already
 * refracted, two awaiting refraction on the Refraction Queue) and one seen six
 * days ago with a refraction and a signed consultation note. Every reading
 * passes the refraction table's CHECKs (axis 0 to 180, pressure 0 to 80,
 * powers in 0.25 steps within range) and the ophthalmology template's lists.
 * Runs after the demo data (the patients' ids, and so their UHIDs, follow
 * theirs) and before the patient details, which give these patients their
 * registration and general consents like every other.
 */

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const EYE_PATIENTS = [
  { name: "Kamala Venkataraman", age: 67, sex: "F", phone: "9845012761", address: "14, 3rd Cross, Malleswaram, Bengaluru 560003", bloodGroup: "B+", allergies: null },
  { name: "Abdul Rahim Khan", age: 58, sex: "M", phone: "9886023418", address: "22, Frazer Town Main Road, Bengaluru 560005", bloodGroup: "O+", allergies: null },
  { name: "Sowmya Iyer", age: 24, sex: "F", phone: "9741130952", address: "Flat 302, Lakeview Apartments, HSR Layout, Bengaluru 560102", bloodGroup: "A+", allergies: null },
  { name: "Prakash Gowda", age: 45, sex: "M", phone: "9900345127", address: "56, 8th Main, Vijayanagar, Bengaluru 560040", bloodGroup: "AB+", allergies: "Sulpha drugs (rash)" },
] as const;

export async function seedEyeClinic(db: Db, now: Date): Promise<void> {
  const eyeDoctors = await db
    .select()
    .from(s.consultant)
    .where(eq(s.consultant.department, "Ophthalmology"))
    .orderBy(asc(s.consultant.id));
  if (eyeDoctors.length === 0) return;
  const users = await db.select().from(s.appUser).orderBy(asc(s.appUser.id));
  const refractionist = users.find((u) => u.role === "refractionist" && u.active);
  const doctorLogin = (consultantId: number) => users.find((u) => u.role === "doctor" && u.consultantId === consultantId)?.id ?? null;
  const cash = await db.select().from(s.payer).where(eq(s.payer.type, "cash")).orderBy(asc(s.payer.id)).then((r) => r[0]);

  // The eye clinic's consultation tariff, added after every other service.
  await db.insert(s.service).values({ name: "Ophthalmology Consultation", category: "Consultation", rate: 600 });

  // Patients: ids (and so UHID serials) after the demo data's.
  const maxId = (await db.select({ n: sql<number>`coalesce(max(${s.patient.id}), 0)::int` }).from(s.patient))[0].n;
  const registered = (i: number) => new Date(now.getTime() - (40 + i * 23) * DAY);
  const patients = await db
    .insert(s.patient)
    .values(
      EYE_PATIENTS.map((p, i) => ({
        uhid: formatUhid(maxId + 1 + i, registered(i)),
        name: p.name,
        age: p.age,
        sex: p.sex,
        phone: p.phone,
        address: p.address,
        bloodGroup: p.bloodGroup,
        allergies: p.allergies,
        createdAt: registered(i),
      }))
    )
    .returning();
  const pid = (name: string) => patients.find((p) => p.name === name)!.id;

  // Today's visits, earliest first, each in the past and still today.
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const bookedAt = (k: number) => {
    const t = Math.max(now.getTime() - (50 - k * 12) * MIN, dayStart + (k + 1) * MIN);
    return new Date(Math.min(t, now.getTime() - MIN));
  };
  const visit = async (name: string, consultantId: number, startedAt: Date, status: string) => {
    const [enc] = await db
      .insert(s.encounter)
      .values({ patientId: pid(name), type: "opd", department: "Ophthalmology", consultantId, startedAt, endedAt: null, status })
      .returning();
    if (cash) await db.insert(s.encounterPayer).values({ encounterId: enc.id, payerId: cash.id });
    return enc;
  };

  const meenakshi = eyeDoctors[0];
  const arvind = eyeDoctors[1] ?? eyeDoctors[0];

  // Refracted this morning: a diabetic on review, recorded by the refractionist.
  const abdul = await visit("Abdul Rahim Khan", arvind.id, bookedAt(0), "waiting");
  if (refractionist) {
    await db.insert(s.refraction).values({
      encounterId: abdul.id,
      recordedBy: refractionist.id,
      recordedAt: new Date(Math.min(abdul.startedAt.getTime() + 12 * MIN, now.getTime() - MIN)),
      odUnaidedVa: "6/18",
      osUnaidedVa: "6/12",
      odPinholeVa: "6/9",
      osPinholeVa: "6/9",
      odSphere: "-1.25",
      osSphere: "-0.75",
      odCylinder: "-0.50",
      osCylinder: "-0.25",
      odAxis: 90,
      osAxis: 85,
      odAdd: "2.00",
      osAdd: "2.00",
      odBcva: "6/6",
      osBcva: "6/6",
      iopOd: 16,
      iopOs: 17,
      iopMethod: "Non-contact tonometry",
      notes: "Pupils dilated with tropicamide for the fundus examination.",
    });
  }
  // Awaiting refraction.
  await visit("Kamala Venkataraman", meenakshi.id, bookedAt(1), "waiting");
  await visit("Sowmya Iyer", arvind.id, bookedAt(2), "waiting");

  // Seen six days ago: refraction, then a signed consultation note.
  const pastAt = new Date(dayStart - 6 * DAY + 10 * 60 * MIN + 20 * MIN);
  const past = await visit("Prakash Gowda", meenakshi.id, pastAt, "consulted");
  if (refractionist) {
    await db.insert(s.refraction).values({
      encounterId: past.id,
      recordedBy: refractionist.id,
      recordedAt: new Date(pastAt.getTime() + 10 * MIN),
      odUnaidedVa: "6/6",
      osUnaidedVa: "6/6",
      odSphere: "0.00",
      osSphere: "0.00",
      odAdd: "1.50",
      osAdd: "1.50",
      odBcva: "6/6",
      osBcva: "6/6",
      iopOd: 14,
      iopOs: 15,
      iopMethod: "Goldmann applanation",
      notes: null,
    });
  }
  await db.insert(s.clinicalNote).values({
    encounterId: past.id,
    templateKey: "ophthalmology",
    payload: {
      chief_complaint: "Difficulty reading small print and the mobile phone for six months, both eyes.",
      duration: "6 months",
      eye_affected: "Both eyes",
      ocular_history: "No glasses so far. No eye surgery or injury.",
      systemic_history: "No diabetes or hypertension.",
      od_unaided_va: "6/6",
      os_unaided_va: "6/6",
      od_bcva: "6/6",
      os_bcva: "6/6",
      od_sphere: "0.00",
      os_sphere: "0.00",
      od_add: "+1.50",
      os_add: "+1.50",
      od_iop: "14",
      os_iop: "15",
      iop_method: "Goldmann applanation",
      od_cornea: "Clear",
      os_cornea: "Clear",
      od_lens: "Clear",
      os_lens: "Clear",
      od_fundus: "Disc healthy, macula and periphery normal",
      os_fundus: "Disc healthy, macula and periphery normal",
      provisional_diagnosis: "Presbyopia, both eyes.",
      plan: "Reading glasses. Review in one year, earlier if vision changes.",
      spectacle_prescription: "Near vision only: +1.50 D each eye, single vision reading glasses.",
      follow_up: "One year, for a routine eye check",
      [NOTE_MODE_KEY]: "consult",
    },
    authoredBy: doctorLogin(meenakshi.id),
    createdAt: new Date(pastAt.getTime() + 35 * MIN),
    signed: true,
  });
}
