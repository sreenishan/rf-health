import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { first, type db as DB } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { HOSPITAL, WARDS, PAYERS } from "@/lib/constants";
import { hashPassword } from "@/lib/passwords";
import { seedPassword, usernameFor } from "./credentials";
import { SEED_SPECIALTIES } from "./specialties";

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
 * The two ophthalmologists (Specialty EMR Phase 3, appended so every earlier
 * consultant keeps its id) have no avatar yet: an initial disc shows. Nor
 * have the four added for the new specialty templates (owner request, 30 Nov
 * 2026, migration 0036), one per specialty, appended likewise, nor the
 * twenty-eight of "every clinical department its own template" (owner
 * request, 30 Nov 2026, migration 0037): two for each of its twelve
 * specialties, then a second for each of the four of 0036, appended likewise.
 * Dentists are registered with the State Dental Council and physiotherapists
 * with the State Council for Occupational Therapy and Physiotherapy, so
 * their numbers are in those councils' forms. A physiotherapist is not a
 * registered medical practitioner and is not titled "Dr.".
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
  { name: "Dr. Meenakshi Sundaram", qualification: "MBBS, MS (Ophthalmology)", regNo: "SMC/61207", department: "Ophthalmology", photo: null },
  { name: "Dr. Arvind Kulkarni", qualification: "MBBS, DO, DNB (Ophthalmology)", regNo: "SMC/63518", department: "Ophthalmology", photo: null },
  { name: "Dr. Rajesh Krishnamurthy", qualification: "MBBS, MD (General Medicine), DM (Cardiology)", regNo: "SMC/52916", department: "Cardiology", photo: null },
  { name: "Dr. Prashanth Shetty", qualification: "MBBS, MS (ENT)", regNo: "SMC/57243", department: "ENT", photo: null },
  { name: "Dr. Suresh Babu Naidu", qualification: "MBBS, MS (General Surgery), FMAS", regNo: "SMC/45380", department: "General Surgery", photo: null },
  { name: "Dr. Ayesha Fathima", qualification: "MBBS, MD (Dermatology, Venereology & Leprosy)", regNo: "SMC/62754", department: "Dermatology", photo: null },
  { name: "Dr. Vivek Menon", qualification: "MBBS, MD (General Medicine), DM (Neurology)", regNo: "SMC/53172", department: "Neurology", photo: null },
  { name: "Dr. Nandita Banerjee", qualification: "MBBS, DNB (General Medicine), DM (Neurology)", regNo: "SMC/60845", department: "Neurology", photo: null },
  { name: "Dr. Sanjay Deshmukh", qualification: "MBBS, MD (General Medicine), DM (Nephrology)", regNo: "SMC/49638", department: "Nephrology", photo: null },
  { name: "Dr. Rukhsana Ansari", qualification: "MBBS, MD (General Medicine), DNB (Nephrology)", regNo: "SMC/64021", department: "Nephrology", photo: null },
  { name: "Dr. Gaurav Malhotra", qualification: "MBBS, MD (General Medicine), DM (Gastroenterology)", regNo: "SMC/55487", department: "Gastroenterology", photo: null },
  { name: "Dr. Kalpana Iyer", qualification: "MBBS, MD (General Medicine), DM (Medical Gastroenterology)", regNo: "SMC/58716", department: "Gastroenterology", photo: null },
  { name: "Dr. Manpreet Singh Gill", qualification: "MBBS, MD (Respiratory Medicine)", regNo: "SMC/50394", department: "Pulmonology", photo: null },
  { name: "Dr. Shruti Patwardhan", qualification: "MBBS, DTCD, DNB (Respiratory Diseases)", regNo: "SMC/63859", department: "Pulmonology", photo: null },
  { name: "Dr. Ritu Saxena", qualification: "MBBS, MD (General Medicine), DM (Endocrinology)", regNo: "SMC/57102", department: "Endocrinology", photo: null },
  { name: "Dr. Arun Pillai", qualification: "MBBS, MD (General Medicine), DNB (Endocrinology)", regNo: "SMC/61946", department: "Endocrinology", photo: null },
  { name: "Dr. Smita Bhattacharya", qualification: "MBBS, MD (General Medicine), DM (Clinical Immunology & Rheumatology)", regNo: "SMC/54263", department: "Rheumatology", photo: null },
  { name: "Dr. Nikhil Joshi", qualification: "MBBS, MD (General Medicine), DM (Rheumatology)", regNo: "SMC/65310", department: "Rheumatology", photo: null },
  { name: "Dr. Ashok Varghese", qualification: "MBBS, MD (General Medicine), DM (Medical Oncology)", regNo: "SMC/46829", department: "Medical Oncology", photo: null },
  { name: "Dr. Pallavi Sinha", qualification: "MBBS, MD (General Medicine), DNB (Medical Oncology)", regNo: "SMC/62587", department: "Medical Oncology", photo: null },
  { name: "Dr. Ananya Rathore", qualification: "MBBS, MD (Psychiatry)", regNo: "SMC/64692", department: "Psychiatry", photo: null },
  { name: "Dr. Tushar Kale", qualification: "MBBS, DPM, DNB (Psychiatry)", regNo: "SMC/56048", department: "Psychiatry", photo: null },
  { name: "Dr. Vinod Chauhan", qualification: "MBBS, MS (General Surgery), MCh (Urology)", regNo: "SMC/47915", department: "Urology", photo: null },
  { name: "Dr. Vandana Hiremath", qualification: "MBBS, MS (General Surgery), DNB (Genitourinary Surgery)", regNo: "SMC/60273", department: "Urology", photo: null },
  { name: "Dr. Amit Thakkar", qualification: "BDS, MDS (Oral & Maxillofacial Surgery)", regNo: "MSDC/A-18426", department: "Dental", photo: null },
  { name: "Dr. Snehal Gokhale", qualification: "BDS, MDS (Conservative Dentistry & Endodontics)", regNo: "MSDC/A-24731", department: "Dental", photo: null },
  { name: "Dr. Girish Bhat", qualification: "MBBS, MD (Anaesthesiology)", regNo: "SMC/52608", department: "Anaesthesiology", photo: null },
  { name: "Dr. Preeti Choudhary", qualification: "MBBS, DA, DNB (Anaesthesiology)", regNo: "SMC/59357", department: "Anaesthesiology", photo: null },
  { name: "Nilesh Kadam", qualification: "BPT, MPT (Musculoskeletal)", regNo: "MSCOTPT/P-03187", department: "Physiotherapy", photo: null },
  { name: "Shweta Kapoor", qualification: "BPT, MPT (Neurology)", regNo: "MSCOTPT/P-04462", department: "Physiotherapy", photo: null },
  { name: "Dr. Swapna Kurian", qualification: "MBBS, MD (General Medicine), DNB (Cardiology)", regNo: "SMC/55931", department: "Cardiology", photo: null },
  { name: "Dr. Madhuri Sharma", qualification: "MBBS, DLO, DNB (ENT)", regNo: "SMC/62118", department: "ENT", photo: null },
  { name: "Dr. Tanvi Mohanty", qualification: "MBBS, MS (General Surgery)", regNo: "SMC/65874", department: "General Surgery", photo: null },
  { name: "Dr. Sameer Kazi", qualification: "MBBS, DVD, DNB (Dermatology, Venereology & Leprosy)", regNo: "SMC/58490", department: "Dermatology", photo: null },
] as const;

/**
 * The demo's further logins (fictional staff), so every role has several on the
 * sign-in page: a doctor login for every seeded consultant (each linked
 * to its own consultant), four nurses, and three of every other role.
 * Appended only: earlier entries keep their order (and so their ids).
 */
export const MORE_LOGINS: { name: string; role: s.AppUser["role"]; username: string; consultant?: (typeof CONSULTANTS)[number]["name"] }[] = [
  { name: "Anjali Deshpande", role: "front_desk", username: "anjali" },
  { name: CONSULTANTS[2].name, role: "doctor", username: "srinivas", consultant: CONSULTANTS[2].name },
  { name: CONSULTANTS[4].name, role: "doctor", username: "padmaja", consultant: CONSULTANTS[4].name },
  { name: CONSULTANTS[6].name, role: "doctor", username: "venkat", consultant: CONSULTANTS[6].name },
  { name: "Sr. Revathi Pillai", role: "nurse", username: "revathi" },
  { name: "Shalini Gaikwad", role: "nurse", username: "shalini" },
  { name: "Farhan Shaikh", role: "billing", username: "farhan" },
  { name: "Neha Kulkarni", role: "lab", username: "neha" },
  { name: "Sandeep Joshi", role: "radiology", username: "sandeep" },
  { name: "Pooja Bhosale", role: "pharmacy", username: "pooja" },
  { name: "Rohit Agarwal", role: "insurance", username: "rohit" },
  { name: "Lakshmi Narayanan", role: "mrd", username: "lakshmi" },
  { name: "Vikram Patil", role: "admin", username: "vikram" },
  // Every remaining consultant gets its own doctor login.
  { name: CONSULTANTS[1].name, role: "doctor", username: "anitha", consultant: CONSULTANTS[1].name },
  { name: CONSULTANTS[3].name, role: "doctor", username: "kiran", consultant: CONSULTANTS[3].name },
  { name: CONSULTANTS[5].name, role: "doctor", username: "sunitha", consultant: CONSULTANTS[5].name },
  { name: CONSULTANTS[7].name, role: "doctor", username: "lakshmidevi", consultant: CONSULTANTS[7].name },
  // A third login for every other desk, a fourth nurse.
  { name: "Harish Kamath", role: "front_desk", username: "harish" },
  { name: "Sr. Grace D'Souza", role: "nurse", username: "grace" },
  { name: "Manoj Iyer", role: "billing", username: "manoj" },
  { name: "Divya Hegde", role: "lab", username: "divya" },
  { name: "Naveen Chandra", role: "radiology", username: "naveen" },
  { name: "Imran Qureshi", role: "pharmacy", username: "imran" },
  { name: "Swati Mehta", role: "insurance", username: "swati" },
  { name: "Gopal Rao", role: "mrd", username: "gopal" },
  { name: "Sudha Ramesh", role: "admin", username: "sudha" },
  // Specialty EMR Phase 3, appended so every earlier login keeps its id: a
  // doctor login for each ophthalmologist, and two refractionists.
  { name: CONSULTANTS[8].name, role: "doctor", username: "meenakshi", consultant: CONSULTANTS[8].name },
  { name: CONSULTANTS[9].name, role: "doctor", username: "arvind", consultant: CONSULTANTS[9].name },
  { name: "Farida Sheikh", role: "refractionist", username: "farida" },
  { name: "Joseph Mathew", role: "refractionist", username: "joseph" },
  // Every department's Head signs in (owner decision, 30 Nov 2026), appended
  // so every earlier login keeps its id. Each is linked to its staff record
  // by ./departments (seedHospitalDepartments): the OT nurse in charge and a
  // casualty nurse in charge (nurses), and a staff login for each
  // non-clinical department's head (Housekeeping, Accounts, Biomedical &
  // Maintenance, Stores & Purchase, IT, Dietary & Kitchen, Laundry, CSSD,
  // Security). The other departments' heads are earlier logins.
  { name: "Sr. Beena Mathew", role: "nurse", username: "beena" },
  { name: "Sr. Nirmala Fernandes", role: "nurse", username: "nirmala" },
  { name: "Savitri Devi", role: "staff", username: "savitri" },
  { name: "Venkatesh Iyengar", role: "staff", username: "venkatesh" },
  { name: "Karthik Subramanian", role: "staff", username: "karthik" },
  { name: "Mahesh Gupta", role: "staff", username: "mahesh" },
  { name: "Siddharth Rane", role: "staff", username: "siddharth" },
  { name: "Usha Raghavan", role: "staff", username: "usha" },
  { name: "Chandrakant More", role: "staff", username: "chandrakant" },
  { name: "Jayanthi Krishnamurthy", role: "staff", username: "jayanthi" },
  { name: "Mohammed Rafiq", role: "staff", username: "rafiq" },
  // The new specialty templates (owner request, 30 Nov 2026, migration 0036),
  // appended so every earlier login keeps its id: a doctor login for each
  // new consultant, so each template can be shown from its own specialty.
  { name: CONSULTANTS[10].name, role: "doctor", username: "rajesh", consultant: CONSULTANTS[10].name },
  { name: CONSULTANTS[11].name, role: "doctor", username: "prashanth", consultant: CONSULTANTS[11].name },
  { name: CONSULTANTS[12].name, role: "doctor", username: "suresh", consultant: CONSULTANTS[12].name },
  { name: CONSULTANTS[13].name, role: "doctor", username: "ayesha", consultant: CONSULTANTS[13].name },
  // Every clinical department its own template (owner request, 30 Nov 2026,
  // migration 0037), appended so every earlier login keeps its id: a doctor
  // login for each of the twenty-eight consultants added with it, in their
  // order (two per new specialty, then the second of each of the four of 0036).
  { name: CONSULTANTS[14].name, role: "doctor", username: "vivek", consultant: CONSULTANTS[14].name },
  { name: CONSULTANTS[15].name, role: "doctor", username: "nandita", consultant: CONSULTANTS[15].name },
  { name: CONSULTANTS[16].name, role: "doctor", username: "sanjay", consultant: CONSULTANTS[16].name },
  { name: CONSULTANTS[17].name, role: "doctor", username: "rukhsana", consultant: CONSULTANTS[17].name },
  { name: CONSULTANTS[18].name, role: "doctor", username: "gaurav", consultant: CONSULTANTS[18].name },
  { name: CONSULTANTS[19].name, role: "doctor", username: "kalpana", consultant: CONSULTANTS[19].name },
  { name: CONSULTANTS[20].name, role: "doctor", username: "manpreet", consultant: CONSULTANTS[20].name },
  { name: CONSULTANTS[21].name, role: "doctor", username: "shruti", consultant: CONSULTANTS[21].name },
  { name: CONSULTANTS[22].name, role: "doctor", username: "ritu", consultant: CONSULTANTS[22].name },
  { name: CONSULTANTS[23].name, role: "doctor", username: "arun", consultant: CONSULTANTS[23].name },
  { name: CONSULTANTS[24].name, role: "doctor", username: "smita", consultant: CONSULTANTS[24].name },
  { name: CONSULTANTS[25].name, role: "doctor", username: "nikhil", consultant: CONSULTANTS[25].name },
  { name: CONSULTANTS[26].name, role: "doctor", username: "ashok", consultant: CONSULTANTS[26].name },
  { name: CONSULTANTS[27].name, role: "doctor", username: "pallavi", consultant: CONSULTANTS[27].name },
  { name: CONSULTANTS[28].name, role: "doctor", username: "ananya", consultant: CONSULTANTS[28].name },
  { name: CONSULTANTS[29].name, role: "doctor", username: "tushar", consultant: CONSULTANTS[29].name },
  { name: CONSULTANTS[30].name, role: "doctor", username: "vinod", consultant: CONSULTANTS[30].name },
  { name: CONSULTANTS[31].name, role: "doctor", username: "vandana", consultant: CONSULTANTS[31].name },
  { name: CONSULTANTS[32].name, role: "doctor", username: "amit", consultant: CONSULTANTS[32].name },
  { name: CONSULTANTS[33].name, role: "doctor", username: "snehal", consultant: CONSULTANTS[33].name },
  { name: CONSULTANTS[34].name, role: "doctor", username: "girish", consultant: CONSULTANTS[34].name },
  { name: CONSULTANTS[35].name, role: "doctor", username: "preeti", consultant: CONSULTANTS[35].name },
  { name: CONSULTANTS[36].name, role: "doctor", username: "nilesh", consultant: CONSULTANTS[36].name },
  { name: CONSULTANTS[37].name, role: "doctor", username: "shweta", consultant: CONSULTANTS[37].name },
  { name: CONSULTANTS[38].name, role: "doctor", username: "swapna", consultant: CONSULTANTS[38].name },
  { name: CONSULTANTS[39].name, role: "doctor", username: "madhuri", consultant: CONSULTANTS[39].name },
  { name: CONSULTANTS[40].name, role: "doctor", username: "tanvi", consultant: CONSULTANTS[40].name },
  { name: CONSULTANTS[41].name, role: "doctor", username: "sameer", consultant: CONSULTANTS[41].name },
  // Hospital Operations roles (migration 0038 + 0039), appended so every
  // earlier login keeps its id.
  { name: "Rajan Pillai",   role: "laundry_supervisor",     username: "rajan"   },
  { name: "Meena Krishnan", role: "laundry_staff",          username: "meena"   },
  { name: "Bhavani Nair",   role: "housekeeping_supervisor", username: "bhavani" },
  { name: "Devi Shankar",   role: "housekeeping_staff",     username: "devi"    },
];

/** Bed counts per ward — ~40 beds total across the four wards. */
export const WARD_BED_COUNTS: Record<string, { count: number; prefix: string }> = {
  "General Ward": { count: 16, prefix: "G" },
  "Semi-Private": { count: 12, prefix: "SP" },
  Private: { count: 8, prefix: "P" },
  ICU: { count: 6, prefix: "ICU" },
};

/**
 * The consultation tariffs of the specialties added on 30 Nov 2026 (migrations
 * 0036 and 0037), in whole rupees. Demo rates: the hospital sets its own in
 * Masters, Services. The migrations add none (as 0021 added none for
 * Ophthalmology). A visit is charged by the "<Specialty> Consultation" row
 * (consultationServiceName in @/lib/billing), so Physiotherapy's is that name
 * too: the charge for one physiotherapy session.
 */
export const NEW_SPECIALTY_TARIFFS = [
  { name: "Cardiology Consultation", rate: 800 },
  { name: "ENT Consultation", rate: 600 },
  { name: "General Surgery Consultation", rate: 700 },
  { name: "Dermatology Consultation", rate: 600 },
  { name: "Neurology Consultation", rate: 900 },
  { name: "Nephrology Consultation", rate: 800 },
  { name: "Gastroenterology Consultation", rate: 900 },
  { name: "Pulmonology Consultation", rate: 700 },
  { name: "Endocrinology Consultation", rate: 800 },
  { name: "Rheumatology Consultation", rate: 800 },
  { name: "Medical Oncology Consultation", rate: 1000 },
  { name: "Psychiatry Consultation", rate: 800 },
  { name: "Urology Consultation", rate: 700 },
  { name: "Dental Consultation", rate: 400 },
  { name: "Anaesthesiology Consultation", rate: 600 },
  { name: "Physiotherapy Consultation", rate: 500 },
] as const;

export async function runSeed(db: Db): Promise<void> {
  // Read (and checked against the password rule) before anything is written,
  // so a refused HMS_SEED_PASSWORD leaves the database empty, not half seeded.
  const password = seedPassword();

  // ── Hospital profile ────────────────────────────────────────────────────
  await db.insert(s.hospitalProfile)
        .values({
          name: HOSPITAL.name,
          address: HOSPITAL.address,
          phone: HOSPITAL.phone,
          email: HOSPITAL.email,
          logoUrl: HOSPITAL.logoUrl,
          regNo: HOSPITAL.regNo,
          gstin: HOSPITAL.gstin,
        });

  // ── Specialties (the master every department name refers to) ─────────────
  await db.insert(s.specialty)
        .values(
          SEED_SPECIALTIES.map((sp) => ({
            name: sp.name,
            templateKey: sp.templateKey,
            performsSurgery: sp.performsSurgery,
          }))
        )
        .onConflictDoNothing();
  // Migration 0021 adds Ophthalmology inactive (its template is a draft
  // pending clinical review); the demo turns it on so the eye clinic shows.
  // Migration 0036 adds Cardiology, ENT, General Surgery and Dermatology
  // inactive for the same reason, and 0037 the twelve after them (every
  // seeded specialty after the first four); the demo turns them on too.
  await db
        .update(s.specialty)
        .set({ active: true })
        .where(inArray(s.specialty.name, SEED_SPECIALTIES.slice(4).map((sp) => sp.name)));

  // ── Consultants ─────────────────────────────────────────────────────────
  await db.insert(s.consultant)
        .values(
          CONSULTANTS.map((c) => ({
            name: c.name,
            qualification: c.qualification,
            regNo: c.regNo,
            department: c.department,
            photoUrl: c.photo,
          }))
        );
  const consultants = await db.select().from(s.consultant);
  // Each consultant's specialty as their primary (0020): the list booking and surgery read.
  const specialtyIds = new Map((await db.select().from(s.specialty)).map((sp) => [sp.name, sp.id]));
  await db.insert(s.consultantSpecialty)
        .values(
          consultants
            .filter((c) => specialtyIds.has(c.department))
            .map((c) => ({ consultantId: c.id, specialtyId: specialtyIds.get(c.department)!, isPrimary: true }))
        )
        .onConflictDoNothing();
  const docByDept = (dept: string) => consultants.find((c) => c.department === dept)!;

  // ── Logins (usernames and any seed password are set by seedCredentials) ──
  await db.insert(s.appUser)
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
        ]);
  // More demo logins per role, after the ten above (ids 11 on), so each role's
  // original login keeps its id, its username and its place at the head of the
  // sign-in page's list. Usernames are fixed here; any seed password is set by
  // seedCredentials as for the ten.
  const consultantNamed = (name: string) => consultants.find((c) => c.name === name)!.id;
  await db.insert(s.appUser).values(
    MORE_LOGINS.map((u) => ({
      name: u.name,
      role: u.role,
      username: u.username,
      consultantId: u.consultant ? consultantNamed(u.consultant) : null,
    }))
  );
  await seedCredentials(db, password);

  // ── Wards and beds ──────────────────────────────────────────────────────
  await db.insert(s.ward)
        .values(WARDS.map((w) => ({ name: w.name, roomType: w.roomType, dailyRate: w.dailyRate })));
  const wards = await db.select().from(s.ward);

  for (const w of wards) {
    const cfg = WARD_BED_COUNTS[w.name];
    if (!cfg) continue;
    await db.insert(s.bed)
            .values(
              Array.from({ length: cfg.count }, (_, i) => ({
                wardId: w.id,
                bedNumber: `${cfg.prefix}-${String(i + 1).padStart(2, "0")}`,
                status: "vacant" as const,
              }))
            );
  }

  // ── Payers ──────────────────────────────────────────────────────────────
  await db.insert(s.payer)
        .values(
          PAYERS.map((p) => ({
            name: p.name,
            type: p.type,
            copayPercent: p.copayPercent,
            coveredRoomRate: p.coveredRoomRate,
          }))
        );

  // ── Volume + realism pass ───────────────────────────────────────────────
  const { seedDemoData } = await import("./demo-data");
  await seedDemoData(db);

  // The eye clinic (Specialty EMR Phase 3): its tariff, a few patients with
  // today's visits and refractions, and one past consultation. Before the
  // patient details, which give every patient their consents.
  const { seedEyeClinic } = await import("./eye-clinic");
  await seedEyeClinic(db, new Date());

  // The specialties added on 30 Nov 2026 (migrations 0036 and 0037): each one's
  // consultation tariff, after every other service, so a visit to it is
  // charged like any other ("<Specialty> Consultation", @/lib/billing).
  await db.insert(s.service).values(NEW_SPECIALTY_TARIFFS.map((t) => ({ name: t.name, category: "Consultation" as const, rate: t.rate })));

  // Richer patient details: consents, structured allergies, medication history.
  const { seedPatientDetails } = await import("./patient-details");
  await seedPatientDetails(db, new Date());

  // Discharge summaries (hospital feedback step 3): one signed and one draft on current inpatients.
  const { seedDischargeSummaries } = await import("./discharge-summaries");
  await seedDischargeSummaries(db, new Date());

  // Medicine requests and ward stock (hospital feedback step 4): each ward's
  // stock list, one dose given from it, and requests in every status on
  // current inpatients and casualty patients.
  const { seedMedicineRequests } = await import("./medicine-requests");
  await seedMedicineRequests(db, new Date());

  // The administration foundation (hospital feedback step 5a): the
  // hospital's departments (six, Medical, and the rest added on 30 Nov
  // 2026), about 30 staff with reporting lines (the desks' logins linked),
  // and three module grants to non-clinical logins.
  const { seedAdminFoundation } = await import("./admin-foundation");
  await seedAdminFoundation(db, new Date());

  // Assets (hospital feedback step 5b): 26 assets across the six departments
  // (warranty and AMC ending soon, one needing repair, one disposed), one
  // completed and one pending transfer, and Assets granted to two logins.
  const { seedAssets } = await import("./assets");
  await seedAssets(db, new Date());
  // Maintenance (0033): plans and tickets on the seeded assets; Maintenance granted to Harish Kamath.
  await (await import("./maintenance")).seedMaintenance(db, new Date());

  // Leave management (hospital feedback step 5d): a Medical department with
  // a staff record for every doctor login (no manager: the administrator
  // decides their leave), four leave types, this year's balances for every
  // active staff member, and leave in every state (one doctor's approved
  // leave from tomorrow is on her Calendar).
  const { seedLeave } = await import("./leave");
  await seedLeave(db, new Date());

  // Approval requests (hospital feedback step 5e): approval limits for three
  // heads (the Nursing Superintendent, the Chief Pharmacist, the
  // Administrative Officer) and requests in every state (pending with a
  // first manager, passed up a level, an asset transfer pending, approved,
  // rejected, returned for changes, withdrawn), each routed up its line as
  // the actions route it.
  const { seedRequests } = await import("./requests");
  await seedRequests(db, new Date());

  // Department requests (0033, owner 29 Nov 2026): Heads of Department (and
  // Nursing's Deputy), Department Requests granted to the accountant, and
  // replace and add requests in each state (with the maintenance team,
  // confirmed and pending a manager, approved, returned, rejected).
  const { seedDepartmentRequests } = await import("./department-requests");
  await seedDepartmentRequests(db, new Date());

  // Every department's Head (owner decision, 30 Nov 2026): staff records for
  // the desks' logins that had none (laboratory, radiology, insurance,
  // medical records, the refractionists) and for the new departments'
  // heads, each department's Head named, their leave balances, Maintenance
  // granted to the Biomedical & Maintenance head, and a few assets in the
  // new departments. After the department requests (which name the first
  // six departments' heads) and before payroll (which pays them).
  const { seedHospitalDepartments } = await import("./departments");
  await seedHospitalDepartments(db, new Date());

  // Payroll (hospital feedback step 5f): salary structures for the
  // non-doctor staff (one raise; one housekeeping staff member not yet set),
  // leave without pay (a ward boy last month, a half day this month), last
  // month finalised with an arrears adjustment, and this month a draft with
  // a bonus and a salary advance recovery. Entered by the accountant, who
  // holds Payroll (5a); finalised by the administrator.
  const { seedPayroll } = await import("./payroll");
  await seedPayroll(db, new Date());

  // Billing payments (owner approval 24 Nov 2026): final bills paid in each
  // mode (some settled, some with a balance due), a cancelled receipt, a
  // refund, deposits on stays in hospital, a small discount and one above the
  // approval limit awaiting the administrator. After every bill is seeded.
  const { seedPayments } = await import("./payments");
  await seedPayments(db, new Date());

  // The medication chart (MAR, owner decisions 28 Nov 2026): doses recorded
  // on the stays in hospital, one medicine stopped, one dose left overdue.
  // After the admissions and their prescriptions.
  const { seedMar } = await import("./mar");
  await seedMar(db, new Date());

  await seedBedStates(db);
}

/**
 * A ward is never only "vacant" and "occupied": one bed is being turned round
 * after a discharge, one is out of service, and one is held for a patient
 * whose admission has been advised. Private beds are left alone so the
 * walkthrough always has a vacant Private bed to admit into.
 */
async function seedBedStates(db: Db): Promise<void> {
  const now = new Date();
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

  const wards = await db.select().from(s.ward);
  const held = new Set(
    (await db
            .select({ bedId: s.bedOccupancy.bedId })
            .from(s.bedOccupancy)
            .where(isNull(s.bedOccupancy.toTs)))
      .map((o) => o.bedId)
  );
  const freeIn = async (wardName: string) => {
    const w = wards.find((x) => x.name === wardName);
    if (!w) return [];
    return (await db
          .select()
          .from(s.bed)
          .where(and(eq(s.bed.wardId, w.id), eq(s.bed.status, "vacant")))
          .orderBy(asc(s.bed.id)))
      .filter((b) => !held.has(b.id));
  };

  const general = await freeIn("General Ward");
  const semi = await freeIn("Semi-Private");

  if (general[0]) {
    await db.update(s.bed).set({ status: "cleaning", statusSince: minutesAgo(35) }).where(eq(s.bed.id, general[0].id));
  }
  if (semi[0]) {
    await db.update(s.bed)
            .set({ status: "maintenance", statusNote: "Electrical or call-bell fault", statusSince: minutesAgo(26 * 60) })
            .where(eq(s.bed.id, semi[0].id));
  }

  const request = await db
      .select({ id: s.encounter.id })
      .from(s.encounter)
      .where(eq(s.encounter.status, "admission_advised"))
      .orderBy(asc(s.encounter.startedAt)).then(first);
  if (request && general[1]) {
    await db.update(s.bed)
            .set({ status: "reserved", reservedEncounterId: request.id, statusSince: minutesAgo(20) })
            .where(eq(s.bed.id, general[1].id));
  }
}

/**
 * Seeded logins: a username each, and the seed password when HMS_SEED_PASSWORD
 * is set (see seedPassword), hashed per login with its own salt and flagged to
 * be changed at the first password sign-in. Without it they get no password.
 */
async function seedCredentials(db: Db, password: string | null): Promise<void> {
  await ensureUsernames(db);
  if (!password) return;
  const users = await db.select({ id: s.appUser.id }).from(s.appUser).where(isNull(s.appUser.passwordHash));
  for (const u of users) {
    await db.update(s.appUser)
            .set({ passwordHash: await hashPassword(password), mustChangePassword: true })
            .where(eq(s.appUser.id, u.id));
  }
}

/**
 * Give every login without a username one (the first name, or "admin"). Runs
 * after seeding, and once per process for a database created before sign-in
 * existed. Never sets a password (HMIS-018): a login without one cannot sign
 * in with a password until the administrator sets it in Masters.
 */
export async function ensureUsernames(db: Db): Promise<void> {
  const users = await db.select().from(s.appUser);
  const taken = new Set(users.map((u) => u.username).filter(Boolean));
  for (const u of users) {
    if (u.username) continue;
    let username = usernameFor(u.name, u.role);
    for (let i = 2; taken.has(username); i += 1) username = `${usernameFor(u.name, u.role)}${i}`;
    taken.add(username);
    await db.update(s.appUser).set({ username }).where(eq(s.appUser.id, u.id));
  }
}
