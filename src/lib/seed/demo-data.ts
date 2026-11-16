import { eq } from "drizzle-orm";
import type { Db } from "./index";
import * as s from "@/lib/db/schema";
import { SHIFTS } from "@/lib/constants";
import { formatUhid } from "@/lib/numbering";
import { SEED_TEMPLATE, type SeedSpecialty as Department } from "./specialties";
import { withPinCode } from "./patient-details";
import { splitRoomRent, splitShare } from "@/lib/money";
import { first, one } from "@/lib/db";

/**
 * Volume + realism pass for the demo (§6). Runs after the structural seed in
 * `./index`, which has already created the hospital profile, 8 consultants,
 * 5 logins, 4 wards, 42 vacant beds and the 4 payers.
 *
 * FULLY DETERMINISTIC — there is not one call to Math.random() in this file.
 * The presenter resets between stakeholder walkthroughs and must see the exact
 * same hospital every time. Variety comes from fixed arrays and index
 * arithmetic, never from a shuffle.
 *
 * Every date is computed relative to `new Date()` so the demo reads as current
 * whenever it is shown: today's OPD queue is genuinely today, an eight-day
 * inpatient really has been in for eight days.
 *
 * Layout: named data arrays first, insert logic at the bottom.
 */

/* ══════════════════════════════════════════════════════════════════════════
 * TIME HELPERS
 * ══════════════════════════════════════════════════════════════════════════ */

const MIN = 60_000;
const HOUR = 60 * MIN;

/** A wall-clock time `daysAgo` days before today. DST-safe (date arithmetic). */
function dayAt(now: Date, daysAgo: number, h: number, m: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, h, m, 0, 0);
}

function addMinutes(d: Date, mins: number): Date {
  return new Date(d.getTime() + mins * MIN);
}

function addHours(d: Date, hours: number): Date {
  return new Date(d.getTime() + hours * HOUR);
}

/** Never let a generated timestamp drift into the future mid-demo. */
function clampPast(d: Date, now: Date): Date {
  return d.getTime() > now.getTime() - MIN ? new Date(now.getTime() - MIN) : d;
}

/**
 * Twelve staggered arrival times for today's OPD queue, oldest first.
 * Normally this lands on a natural 9am-to-now morning window; if the demo is
 * shown very early in the day the window compresses so every slot is still
 * today and still in the past.
 */
function opdArrivalTimes(now: Date, count: number): Date[] {
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const eightAm = dayStart + 8 * HOUR;
  const end = Math.max(now.getTime() - 5 * MIN, dayStart);
  const start =
    end - eightAm >= 40 * MIN
      ? Math.max(eightAm, end - 260 * MIN)
      : Math.max(dayStart, end - 55 * MIN);
  const span = end - start;
  const fractions = [0, 0.08, 0.16, 0.23, 0.31, 0.39, 0.47, 0.56, 0.64, 0.73, 0.85, 1];
  return Array.from({ length: count }, (_, i) => {
    const t = start + fractions[i % fractions.length] * span;
    return new Date(Math.floor(t / (5 * MIN)) * (5 * MIN)); // tidy 5-minute clock times
  });
}

/* ══════════════════════════════════════════════════════════════════════════
 * 1. SERVICE MASTER
 * Whole-rupee 2026 rates for a mid-size Pune private hospital.
 * The four "<Department> Consultation" rows are looked up by name by the
 * billing screens — do not rename them.
 * ══════════════════════════════════════════════════════════════════════════ */

type ServiceSeed = { name: string; category: string; rate: number };

const SERVICES: ServiceSeed[] = [
  /* ── Consultation ── */
  { name: "General Medicine Consultation", category: "Consultation", rate: 600 },
  { name: "Orthopaedics Consultation", category: "Consultation", rate: 700 },
  { name: "Obstetrics & Gynaecology Consultation", category: "Consultation", rate: 700 },
  { name: "Paediatrics Consultation", category: "Consultation", rate: 600 },
  { name: "Follow-up Review (within 15 days)", category: "Consultation", rate: 300 },
  { name: "Casualty / Emergency Attendance", category: "Consultation", rate: 900 },

  /* ── Laboratory & imaging ── */
  { name: "Complete Blood Picture (CBP)", category: "Laboratory", rate: 350 },
  { name: "Erythrocyte Sedimentation Rate (ESR)", category: "Laboratory", rate: 150 },
  { name: "Random Blood Sugar (RBS)", category: "Laboratory", rate: 120 },
  { name: "HbA1c (Glycated Haemoglobin)", category: "Laboratory", rate: 650 },
  { name: "Liver Function Test (LFT)", category: "Laboratory", rate: 850 },
  { name: "Renal Function Test (RFT)", category: "Laboratory", rate: 800 },
  { name: "Serum Electrolytes (Na / K / Cl)", category: "Laboratory", rate: 600 },
  { name: "Lipid Profile", category: "Laboratory", rate: 750 },
  { name: "Thyroid Profile (T3, T4, TSH)", category: "Laboratory", rate: 700 },
  { name: "Urine Routine & Microscopy", category: "Laboratory", rate: 200 },
  { name: "Dengue NS1 Antigen", category: "Laboratory", rate: 1200 },
  { name: "Widal Test", category: "Laboratory", rate: 350 },
  { name: "C-Reactive Protein (CRP)", category: "Laboratory", rate: 500 },
  { name: "Blood Grouping & Rh Typing", category: "Laboratory", rate: 150 },
  { name: "Blood Culture & Sensitivity", category: "Laboratory", rate: 1400 },
  { name: "X-Ray Chest PA View", category: "Laboratory", rate: 450 },
  { name: "X-Ray Limb / Joint (AP & Lateral)", category: "Laboratory", rate: 500 },
  { name: "Electrocardiogram (ECG)", category: "Laboratory", rate: 300 },
  { name: "2D Echocardiography", category: "Laboratory", rate: 2200 },
  { name: "Ultrasound Abdomen & Pelvis", category: "Laboratory", rate: 1400 },
  { name: "CT Brain (Plain)", category: "Laboratory", rate: 3500 },

  /* ── Pharmacy ── */
  { name: "Tab. Paracetamol 650 mg (strip of 15)", category: "Pharmacy", rate: 45 },
  { name: "Syrup Paracetamol 125 mg/5 ml (60 ml)", category: "Pharmacy", rate: 52 },
  { name: "Tab. Pantoprazole 40 mg (strip of 10)", category: "Pharmacy", rate: 78 },
  { name: "Inj. Pantoprazole 40 mg (vial)", category: "Pharmacy", rate: 55 },
  { name: "Inj. Ceftriaxone 1 g (vial)", category: "Pharmacy", rate: 95 },
  { name: "Tab. Amoxicillin + Clavulanate 625 mg (strip of 10)", category: "Pharmacy", rate: 210 },
  { name: "Inj. Tramadol 50 mg (ampoule)", category: "Pharmacy", rate: 38 },
  { name: "Inj. Ondansetron 4 mg (ampoule)", category: "Pharmacy", rate: 26 },
  { name: "IV Fluid, Ringer Lactate 500 ml", category: "Pharmacy", rate: 65 },
  { name: "IV Fluid, Normal Saline 0.9% 500 ml", category: "Pharmacy", rate: 55 },
  { name: "Tab. Metformin 500 mg (strip of 15)", category: "Pharmacy", rate: 32 },
  { name: "Tab. Amlodipine 5 mg (strip of 15)", category: "Pharmacy", rate: 28 },
  { name: "Tab. Calcium + Vitamin D3 (strip of 15)", category: "Pharmacy", rate: 96 },
  { name: "Tab. Iron + Folic Acid (strip of 10)", category: "Pharmacy", rate: 48 },
  { name: "ORS Sachet (WHO Formula)", category: "Pharmacy", rate: 22 },
  { name: "Respule, Levosalbutamol 0.63 mg", category: "Pharmacy", rate: 34 },
  { name: "Inj. Human Insulin (Regular) 40 IU vial", category: "Pharmacy", rate: 165 },

  /* ── Procedures ── */
  { name: "Normal Vaginal Delivery", category: "Procedure", rate: 28000 },
  { name: "Lower Segment Caesarean Section (LSCS)", category: "Procedure", rate: 42000 },
  { name: "Dilatation & Curettage (D&C)", category: "Procedure", rate: 12000 },
  { name: "Closed Reduction & POP Cast", category: "Procedure", rate: 6500 },
  { name: "ORIF with Intramedullary Interlocking Nail, Femur", category: "Procedure", rate: 48000 },
  { name: "Hemiarthroplasty, Hip", category: "Procedure", rate: 92000 },
  { name: "Total Knee Replacement (Unilateral)", category: "Procedure", rate: 185000 },
  { name: "Intra-articular Steroid Injection, Knee", category: "Procedure", rate: 2500 },
  { name: "Neonatal Phototherapy, per day", category: "Procedure", rate: 2500 },
  { name: "Central Venous Line Insertion", category: "Procedure", rate: 6500 },

  /* ── Nursing ── */
  { name: "IV Cannulation", category: "Nursing", rate: 150 },
  { name: "Surgical Dressing, Large", category: "Nursing", rate: 450 },
  { name: "Urinary Catheterisation", category: "Nursing", rate: 600 },
  { name: "Nebulisation (per session)", category: "Nursing", rate: 250 },
  { name: "Oxygen Therapy, per hour", category: "Nursing", rate: 120 },
  { name: "Nursing Care, per day", category: "Nursing", rate: 300 },

  /* ── Other ── */
  { name: "Registration & UHID Card", category: "Other", rate: 200 },
  { name: "Medical Records / Case Sheet", category: "Other", rate: 150 },
  { name: "Attendant Meal Pass (per day)", category: "Other", rate: 250 },
  { name: "Ambulance, within city (per trip)", category: "Other", rate: 1500 },
];

const SERVICE_RATE = new Map(SERVICES.map((x) => [x.name, x.rate]));

/** Throws on a typo at seed time rather than pricing something at zero. */
function rateOf(name: string): number {
  const r = SERVICE_RATE.get(name);
  if (r === undefined) throw new Error(`demo seed: no service named "${name}"`);
  return r;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 2. PATIENTS — 60 registered, UHID serials 00001 … 00060
 * Registration dates fan out over roughly the last 18 months (index 0 oldest,
 * the last few registered this week). Each UHID carries its own registration
 * year (IST), so a patient registered in an earlier year carries that year.
 *
 * Every phone number is fictional and follows one rule (14 Nov 2026), so no
 * real person's number is ever on the public demo: a patient's mobile is
 * 90000 followed by their UHID serial in five digits (9000000001 for serial
 * 00001), and their attendant's (section 5 and the discharged stays) is 90001
 * followed by the same serial. Ten digits starting with 9, so it reads as an
 * Indian mobile number; the screens validate a mobile only as required, so
 * nothing refuses it. 90000 and 90001 are kept apart from the test-data
 * generator's 70000 marker (scripts/test-data.ts).
 * ══════════════════════════════════════════════════════════════════════════ */

type PatientSeed = {
  name: string;
  age: number;
  sex: "M" | "F" | "O";
  phone: string;
  address: string;
  bloodGroup: string;
  allergies: string;
};

const NIL = "Nil known";

const PATIENTS: PatientSeed[] = [
  { name: "Ramesh Chandra Reddy", age: 58, sex: "M", phone: "9000000001", address: "Flat 3B, Sunrise Apartments, Gandhi Nagar, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Lakshmi Prasanna Devi", age: 52, sex: "F", phone: "9000000002", address: "House No. 214, Green Park, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Mohammed Abdul Rahman", age: 64, sex: "M", phone: "9000000003", address: "Plot 18, Second Cross, Ashok Nagar, Pune", bloodGroup: "A+", allergies: "Penicillin" },
  { name: "Fatima Begum", age: 47, sex: "F", phone: "9000000004", address: "Flat 7A, Shanti Residency, Doctors Colony, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Srinivas Goud", age: 41, sex: "M", phone: "9000000005", address: "12, Vrindavan Society, Mill Road, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Padmavathi Rani", age: 68, sex: "F", phone: "9000000006", address: "House No. 46, Karkhana, Secunderabad", bloodGroup: "AB+", allergies: "Sulpha drugs" },
  { name: "Joseph Prakash", age: 55, sex: "M", phone: "9000000007", address: "Flat 2C, Gokul Heights, Shivaji Nagar, Pune", bloodGroup: "O-", allergies: NIL },
  { name: "Sailaja Reddy", age: 33, sex: "F", phone: "9000000008", address: "Plot 91, Fourth Main, Vivek Nagar, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Syed Imran Ali", age: 29, sex: "M", phone: "9000000009", address: "House No. 178, Railway Colony, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Anuradha Devi", age: 37, sex: "F", phone: "9000000010", address: "Flat 5D, Anand Apartments, Civil Lines, Pune", bloodGroup: "O+", allergies: "Dust, pollen" },
  { name: "Naresh Kumar Yadav", age: 34, sex: "M", phone: "9000000011", address: "23, Prerana Society, Mill Road, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Vijaya Lakshmi Rao", age: 61, sex: "F", phone: "9000000012", address: "House No. 302, New Sarojini Nagar, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Prabhakar Rao Deshmukh", age: 58, sex: "M", phone: "9000000013", address: "Flat 1A, Meghdoot Towers, Gandhi Nagar, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Ayesha Sultana", age: 27, sex: "F", phone: "9000000014", address: "Plot 37, Third Cross, Market Road, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Krishna Murthy Sarma", age: 72, sex: "M", phone: "9000000015", address: "House No. 89, Sarojini Nagar, Pune", bloodGroup: "AB+", allergies: NIL },
  { name: "Swapna Rani Goud", age: 31, sex: "F", phone: "9000000016", address: "Flat 4B, Sai Krupa, Subhash Nagar, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Mirza Aslam Baig", age: 45, sex: "M", phone: "9000000017", address: "58, Ganesh Nagar Society, New Town, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Nasreen Fatima", age: 39, sex: "F", phone: "9000000018", address: "House No. 131, Sector 5, Pune", bloodGroup: "B-", allergies: NIL },
  { name: "Bhaskar Reddy Kalvala", age: 49, sex: "M", phone: "9000000019", address: "Flat 8C, Silver Oak, Church Street, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Sridevi Anumolu", age: 44, sex: "F", phone: "9000000020", address: "Plot 62, First Main, Padmarao Nagar, Secunderabad", bloodGroup: "A+", allergies: NIL },
  { name: "Mahesh Babu Chowdary", age: 38, sex: "M", phone: "9000000021", address: "Flat 3B, Sunrise Apartments, Patel Nagar, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Rukhsana Begum", age: 56, sex: "F", phone: "9000000022", address: "House No. 214, Doctors Colony, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Daniel Raju Bhukya", age: 42, sex: "M", phone: "9000000023", address: "Plot 18, Second Cross, Riverside, Pune", bloodGroup: "A-", allergies: NIL },
  { name: "Grace Rani Samuel", age: 35, sex: "F", phone: "9000000024", address: "Flat 7A, Shanti Residency, Old Town, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Venkateswara Rao Peddi", age: 66, sex: "M", phone: "9000000025", address: "12, Vrindavan Society, MG Road, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Kavitha Rani Bandaru", age: 30, sex: "F", phone: "9000000026", address: "House No. 46, Park Street, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Shaik Mahaboob Basha", age: 51, sex: "M", phone: "9000000027", address: "Flat 2C, Gokul Heights, Lake View Colony, Pune", bloodGroup: "O+", allergies: "Ibuprofen" },
  { name: "Sunitha Reddy Vemula", age: 28, sex: "F", phone: "9000000028", address: "Plot 91, Fourth Main, Mill Road, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Anil Kumar Reddy", age: 46, sex: "M", phone: "9000000029", address: "House No. 178, Industrial Estate, Pune", bloodGroup: "AB+", allergies: NIL },
  { name: "Meenakshi Sundari", age: 63, sex: "F", phone: "9000000030", address: "Flat 5D, Anand Apartments, Nehru Nagar, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Sai Teja Kondapalli", age: 24, sex: "M", phone: "9000000031", address: "23, Prerana Society, Mill Road, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Divya Sree Pothuri", age: 26, sex: "F", phone: "9000000032", address: "House No. 302, Civil Lines, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Mohammed Ghouse Pasha", age: 59, sex: "M", phone: "9000000033", address: "Flat 1A, Meghdoot Towers, Sector 11, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Zainab Khatoon", age: 33, sex: "F", phone: "9000000034", address: "Plot 37, Third Cross, Ashok Nagar, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Karthik Reddy Sangepu", age: 36, sex: "M", phone: "9000000035", address: "House No. 89, Subhash Nagar, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Sravanthi Yalamanchili", age: 29, sex: "F", phone: "9000000036", address: "Flat 4B, Sai Krupa, Teachers Colony, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Nagarjuna Rao Bollam", age: 53, sex: "M", phone: "9000000037", address: "58, Ganesh Nagar Society, New Colony, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Jyothi Lakshmi Nalla", age: 48, sex: "F", phone: "9000000038", address: "House No. 131, Old Doctors Colony, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Uday Kiran Muppidi", age: 27, sex: "M", phone: "9000000039", address: "Flat 8C, Silver Oak, Vivek Nagar, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Pushpa Latha Gone", age: 57, sex: "F", phone: "9000000040", address: "Plot 62, First Main, Sarojini Nagar, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Abdul Kareem Siddiqui", age: 70, sex: "M", phone: "9000000041", address: "Flat 3B, Sunrise Apartments, Hill Road, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Sameena Banu", age: 25, sex: "F", phone: "9000000042", address: "House No. 214, New Town, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Immanuel Prasad Rayapati", age: 44, sex: "M", phone: "9000000043", address: "Plot 18, Second Cross, Sainikpuri, Secunderabad", bloodGroup: "A+", allergies: NIL },
  { name: "Esther Vijaya Kumari", age: 38, sex: "F", phone: "9000000044", address: "Flat 7A, Shanti Residency, College Road, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Harsha Vardhan Reddy", age: 32, sex: "M", phone: "9000000045", address: "12, Vrindavan Society, Patel Nagar, Pune", bloodGroup: "AB+", allergies: NIL },
  { name: "Shanthi Kumari Adepu", age: 65, sex: "F", phone: "9000000046", address: "House No. 46, New Colony, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Aarav Reddy Kalluri", age: 0, sex: "M", phone: "9000000047", address: "Flat 2C, Gokul Heights, Laxmi Nagar, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Zoya Fatima", age: 6, sex: "F", phone: "9000000048", address: "Plot 91, Fourth Main, Anand Nagar, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Sai Nithin Goud", age: 8, sex: "M", phone: "9000000049", address: "House No. 178, Alwal, Secunderabad", bloodGroup: "B+", allergies: NIL },
  { name: "Aaradhya Chowdary", age: 4, sex: "F", phone: "9000000050", address: "Flat 5D, Anand Apartments, Station Road, Pune", bloodGroup: "O+", allergies: NIL },
  { name: "Ayaan Khan", age: 2, sex: "M", phone: "9000000051", address: "23, Prerana Society, Kamala Nagar, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Joshua Raj Kommu", age: 11, sex: "M", phone: "9000000052", address: "House No. 302, Marredpally, Secunderabad", bloodGroup: "O+", allergies: "Peanuts" },
  { name: "Vihaan Kotha", age: 5, sex: "M", phone: "9000000053", address: "Flat 1A, Meghdoot Towers, Garden Colony, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Nithya Sri Vadlamudi", age: 13, sex: "F", phone: "9000000054", address: "Plot 37, Third Cross, Indira Nagar, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Ramadevi Konda", age: 74, sex: "F", phone: "9000000055", address: "House No. 89, West Marredpally, Secunderabad", bloodGroup: "O+", allergies: NIL },
  { name: "Satyanarayana Murthy Ghanta", age: 79, sex: "M", phone: "9000000056", address: "Flat 4B, Sai Krupa, Model Town, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Keerthi Priya Dandu", age: 23, sex: "F", phone: "9000000057", address: "58, Ganesh Nagar Society, Bank Colony, Pune", bloodGroup: "A+", allergies: NIL },
  { name: "Vamshi Krishna Bandi", age: 35, sex: "M", phone: "9000000058", address: "House No. 131, Bowenpally, Secunderabad", bloodGroup: "O+", allergies: NIL },
  { name: "Anusha Reddy Chinta", age: 29, sex: "F", phone: "9000000059", address: "Flat 8C, Silver Oak, Rajaji Nagar, Pune", bloodGroup: "B+", allergies: NIL },
  { name: "Mohammed Ilyas Khan", age: 40, sex: "M", phone: "9000000060", address: "Plot 62, First Main, Vijay Nagar, Pune", bloodGroup: "A+", allergies: NIL },
];

/** Fixed jitter so registrations do not fall on a perfectly even ladder. */
const REG_JITTER = [0, 3, 1, 6, 2, 5, 0, 4, 2, 7, 1, 3];
const REG_HOUR = [9, 10, 11, 12, 16, 17, 18, 19];
const REG_MINUTE = [5, 20, 35, 50, 15];

function registeredAt(now: Date, i: number): Date {
  const daysAgo = Math.max(0, Math.round(540 - i * 9.3) - REG_JITTER[i % REG_JITTER.length]);
  const at = dayAt(now, daysAgo, REG_HOUR[i % REG_HOUR.length], REG_MINUTE[i % REG_MINUTE.length]);
  return clampPast(at, now);
}

/* ══════════════════════════════════════════════════════════════════════════
 * 3. PRESCRIPTION PRESETS — referenced by drug name from the seeds below.
 * ══════════════════════════════════════════════════════════════════════════ */

type RxPreset = { dose: string; frequency: string; duration: string; quantity: number };

const RX: Record<string, RxPreset> = {
  "Tab. Paracetamol 650 mg": { dose: "650 mg", frequency: "1-1-1", duration: "3 days", quantity: 9 },
  "Syrup Paracetamol 125 mg/5 ml": { dose: "5 ml", frequency: "1-1-1", duration: "3 days", quantity: 1 },
  "Tab. Pantoprazole 40 mg": { dose: "40 mg", frequency: "1-0-0 before food", duration: "10 days", quantity: 10 },
  "Inj. Pantoprazole 40 mg": { dose: "40 mg IV", frequency: "1-0-0", duration: "5 days", quantity: 5 },
  "Inj. Ceftriaxone 1 g": { dose: "1 g IV", frequency: "1-0-1", duration: "5 days", quantity: 10 },
  "Tab. Amoxicillin + Clavulanate 625 mg": { dose: "625 mg", frequency: "1-0-1", duration: "5 days", quantity: 10 },
  "Inj. Tramadol 50 mg": { dose: "50 mg IV", frequency: "SOS for pain", duration: "3 days", quantity: 6 },
  "Inj. Ondansetron 4 mg": { dose: "4 mg IV", frequency: "8th hourly SOS", duration: "2 days", quantity: 6 },
  "IV Fluid, Ringer Lactate 500 ml": { dose: "500 ml", frequency: "8th hourly", duration: "2 days", quantity: 6 },
  "IV Fluid, Normal Saline 500 ml": { dose: "500 ml", frequency: "12th hourly", duration: "2 days", quantity: 4 },
  "Tab. Metformin 500 mg": { dose: "500 mg", frequency: "1-0-1 after food", duration: "30 days", quantity: 60 },
  "Tab. Amlodipine 5 mg": { dose: "5 mg", frequency: "1-0-0", duration: "30 days", quantity: 30 },
  "Tab. Calcium + Vitamin D3 500 mg": { dose: "500 mg", frequency: "0-0-1", duration: "30 days", quantity: 30 },
  "Tab. Ferrous Sulphate + Folic Acid 100 mg/0.5 mg": { dose: "1 tablet", frequency: "0-1-0 after food", duration: "30 days", quantity: 30 },
  "Sachet, ORS 21.8 g": { dose: "1 sachet in 1 litre water", frequency: "After every loose stool", duration: "3 days", quantity: 10 },
  "Respule, Levosalbutamol 0.63 mg": { dose: "0.63 mg nebulised", frequency: "6th hourly", duration: "3 days", quantity: 12 },
  "Inj. Insulin, Human Regular 40 IU/ml": { dose: "6 units subcutaneous", frequency: "TID before meals", duration: "5 days", quantity: 1 },
};

function rxOf(drug: string): RxPreset {
  const r = RX[drug];
  if (!r) throw new Error(`demo seed: no prescription preset for "${drug}"`);
  return r;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 4. CLINICAL NOTE PAYLOADS
 * General Medicine uses the real field keys from templates/general-medicine.json.
 * The other three templates are being authored in parallel, so those payloads
 * stay on the three keys every template carries.
 * ══════════════════════════════════════════════════════════════════════════ */

type NoteInput = {
  complaint: string;
  duration: string;
  hopi: string;
  past: string;
  diagnosis: string;
  plan: string;
  condition?: string;
  pallor?: string;
  oedema?: string;
  cvs?: string;
  rs?: string;
  pa?: string;
  cns?: string;
};

function generalMedicinePayload(n: NoteInput): Record<string, string> {
  return {
    chief_complaint: n.complaint,
    duration: n.duration,
    onset: "Gradual",
    progression: "Improving",
    hopi: n.hopi,
    past_history: n.past,
    personal_history: "Mixed diet, appetite reduced, sleep adequate, bowel and bladder regular.",
    general_condition: n.condition ?? "Stable",
    pallor: n.pallor ?? "Absent",
    icterus: "Absent",
    cyanosis: "Absent",
    oedema: n.oedema ?? "Absent",
    cvs: n.cvs ?? "S1 S2 heard, no murmur",
    rs: n.rs ?? "Bilateral air entry equal, no added sounds",
    pa: n.pa ?? "Soft, non-tender, no organomegaly",
    cns: n.cns ?? "Conscious, oriented, no focal deficit",
    provisional_diagnosis: n.diagnosis,
    plan: n.plan,
  };
}

function notePayload(department: Department, n: NoteInput): Record<string, string> {
  if (department === "General Medicine") return generalMedicinePayload(n);
  return {
    chief_complaint: n.complaint,
    provisional_diagnosis: n.diagnosis,
    plan: n.plan,
  };
}

/* ══════════════════════════════════════════════════════════════════════════
 * 5. INPATIENTS — 24 of the 42 beds, days 1 to 12 of stay, all four wards.
 * ══════════════════════════════════════════════════════════════════════════ */

type VitalsSeed = { bp: string; pulse: number; temp: number; spo2: number; weight: number };

type AdmissionSeed = {
  patient: string;
  department: Department;
  /** 0 or 1 — which of the department's two consultants. */
  doctorSlot: number;
  ward: string;
  bed: string;
  /** 1 = admitted today, 12 = admitted eleven days ago. */
  dayOfStay: number;
  admissionType: string;
  attendantName: string;
  attendantPhone: string;
  advance: number;
  payer: string;
  policyNo: string | null;
  note: NoteInput;
  vitals: VitalsSeed;
  labs: string[];
  drugs: string[];
  nursing: string[];
};

const ADMISSIONS: AdmissionSeed[] = [
  /* ── General Ward (9 of 16) ── */
  {
    patient: "Ramesh Chandra Reddy",
    department: "General Medicine",
    doctorSlot: 0,
    ward: "General Ward",
    bed: "G-01",
    dayOfStay: 4,
    admissionType: "Emergency",
    attendantName: "Sujatha Reddy (wife)",
    attendantPhone: "9000100001",
    advance: 15000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Swelling and redness of the right foot with fever for five days",
      duration: "5 days",
      hopi: "Diabetic for twelve years on oral hypoglycaemics. Noticed a small blister over the right great toe after wearing new footwear, which progressed to swelling of the whole forefoot with discharge. Fever is intermittent, associated with chills. No vomiting, no breathlessness.",
      past: "Type 2 diabetes mellitus since 2014 on Tab. Metformin. No hypertension, no tuberculosis.",
      diagnosis: "Type 2 diabetes mellitus with cellulitis of the right foot",
      plan: "Admit. IV antibiotics, daily dressing, strict glycaemic control with insulin, blood sugar profile four times a day, surgical opinion if collection develops.",
      condition: "Fair",
      pa: "Soft, non-tender, no organomegaly. Right foot: dorsum swollen, erythematous, warm, tender.",
    },
    vitals: { bp: "150/90", pulse: 96, temp: 100.4, spo2: 97, weight: 78 },
    labs: ["Complete Blood Picture (CBP)", "Random Blood Sugar (RBS)", "HbA1c (Glycated Haemoglobin)", "Renal Function Test (RFT)"],
    drugs: ["Inj. Ceftriaxone 1 g", "Inj. Insulin, Human Regular 40 IU/ml", "Tab. Paracetamol 650 mg"],
    nursing: [
      "Dressing of right foot done, slough reduced, granulation tissue appearing. Blood sugar 168 mg/dL before breakfast, insulin given as charted.",
      "Patient slept well. No fever spike during the night. Foot elevated on a pillow as advised.",
      "Evening blood sugar 204 mg/dL, informed duty doctor, correction dose given. Diet counselling reinforced with attendant.",
    ],
  },
  {
    patient: "Padmavathi Rani",
    department: "General Medicine",
    doctorSlot: 1,
    ward: "General Ward",
    bed: "G-02",
    dayOfStay: 7,
    admissionType: "Emergency",
    attendantName: "Suresh Kumar (son)",
    attendantPhone: "9000100006",
    advance: 20000,
    payer: "Arogya TPA Services",
    policyNo: "MA/2026/338291",
    note: {
      complaint: "Cough with expectoration and breathlessness for one week",
      duration: "7 days",
      hopi: "Cough productive of yellowish sputum, associated with right-sided chest pain on deep breathing and fever with chills. Breathlessness on walking to the bathroom. No haemoptysis, no swelling of feet.",
      past: "Hypertension for eight years on regular medication. No diabetes.",
      diagnosis: "Community-acquired pneumonia, right lower lobe",
      plan: "Admit for IV antibiotics and oxygen support. Chest X-ray, CBP, sputum for AFB. Nebulisation 8th hourly, chest physiotherapy, monitor SpO2.",
      condition: "Fair",
      rs: "Right infrascapular crepitations with bronchial breath sounds; left side clear",
    },
    vitals: { bp: "138/84", pulse: 92, temp: 99.8, spo2: 94, weight: 61 },
    labs: ["Complete Blood Picture (CBP)", "X-Ray Chest PA View", "C-Reactive Protein (CRP)", "Serum Electrolytes (Na / K / Cl)"],
    drugs: ["Inj. Ceftriaxone 1 g", "Respule, Levosalbutamol 0.63 mg", "Tab. Paracetamol 650 mg"],
    nursing: [
      "Chest physiotherapy given. Cough less productive today. SpO2 96% on room air, oxygen discontinued.",
      "Nebulisation given at 10 pm and 4 am. Two episodes of cough during the night, otherwise comfortable.",
      "Oral intake improved, took full evening diet. Attendant instructed on steam inhalation.",
    ],
  },
  {
    patient: "Naresh Kumar Yadav",
    department: "General Medicine",
    doctorSlot: 0,
    ward: "General Ward",
    bed: "G-03",
    dayOfStay: 3,
    admissionType: "Emergency",
    attendantName: "Sunitha Yadav (wife)",
    attendantPhone: "9000100011",
    advance: 12000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "High-grade fever with body pains and headache for four days",
      duration: "4 days",
      hopi: "Fever of sudden onset up to 103°F, associated with severe myalgia, retro-orbital pain and two episodes of vomiting. No bleeding from any site. Urine output adequate.",
      past: "No diabetes, no hypertension, no previous hospitalisation.",
      diagnosis: "Dengue fever with thrombocytopenia",
      plan: "Admit for monitoring. IV fluids, platelet count twice daily, strict input–output charting, watch for warning signs. Paracetamol only for fever, avoid NSAIDs.",
      condition: "Fair",
    },
    vitals: { bp: "110/70", pulse: 88, temp: 101.6, spo2: 98, weight: 68 },
    labs: ["Complete Blood Picture (CBP)", "Dengue NS1 Antigen", "Liver Function Test (LFT)", "Urine Routine & Microscopy"],
    drugs: ["IV Fluid, Ringer Lactate 500 ml", "Tab. Paracetamol 650 mg", "Inj. Ondansetron 4 mg"],
    nursing: [
      "Platelet count 78,000/cumm this morning, informed duty doctor. No bleeding manifestations. Tourniquet test negative.",
      "Fever spike to 101°F at 2 am, tepid sponging done, Paracetamol given. Fluids running as charted.",
    ],
  },
  {
    patient: "Sai Nithin Goud",
    department: "Paediatrics",
    doctorSlot: 0,
    ward: "General Ward",
    bed: "G-05",
    dayOfStay: 2,
    admissionType: "Emergency",
    attendantName: "Latha Goud (mother)",
    attendantPhone: "9000100049",
    advance: 10000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Loose stools and vomiting since yesterday morning",
      duration: "1 day",
      hopi: "Eight to ten episodes of watery stools, four episodes of vomiting, reduced oral intake and decreased urine output. History of eating outside food.",
      past: "Immunised for age. No previous admissions.",
      diagnosis: "Acute gastroenteritis with moderate dehydration",
      plan: "Admit for IV fluid correction. ORS after each stool, zinc supplementation, monitor input–output and weight daily.",
    },
    vitals: { bp: "96/62", pulse: 108, temp: 99.2, spo2: 99, weight: 24 },
    labs: ["Complete Blood Picture (CBP)", "Serum Electrolytes (Na / K / Cl)", "Urine Routine & Microscopy"],
    drugs: ["IV Fluid, Ringer Lactate 500 ml", "Sachet, ORS 21.8 g", "Inj. Ondansetron 4 mg"],
    nursing: [
      "Three loose stools since midnight, less watery. Taking ORS well. Urine output improved.",
      "Child active and playful. Mother counselled on hand hygiene and ORS preparation.",
    ],
  },
  {
    patient: "Zainab Khatoon",
    department: "General Medicine",
    doctorSlot: 1,
    ward: "General Ward",
    bed: "G-06",
    dayOfStay: 5,
    admissionType: "Referred",
    attendantName: "Mohammed Yousuf (husband)",
    attendantPhone: "9000100034",
    advance: 15000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Fever with abdominal discomfort for ten days",
      duration: "10 days",
      hopi: "Step-ladder pattern fever, worse in the evenings, with generalised abdominal discomfort, loss of appetite and constipation. Took over-the-counter medication with no relief. Referred from a local clinic.",
      past: "No diabetes, no hypertension. Two uneventful pregnancies.",
      diagnosis: "Enteric fever (Widal positive)",
      plan: "Admit for IV antibiotics for seven days. Soft diet, fever charting 4th hourly, watch for abdominal distension.",
      condition: "Fair",
      pa: "Soft, mild tenderness in the right iliac fossa, spleen just palpable",
    },
    vitals: { bp: "104/68", pulse: 84, temp: 100.8, spo2: 98, weight: 54 },
    labs: ["Complete Blood Picture (CBP)", "Widal Test", "Liver Function Test (LFT)", "Blood Culture & Sensitivity"],
    drugs: ["Inj. Ceftriaxone 1 g", "Tab. Paracetamol 650 mg", "Inj. Pantoprazole 40 mg"],
    nursing: [
      "Afebrile for the last 24 hours. Appetite improving, took soft diet fully.",
      "Temperature 99.4°F at 3 am. Bowel movement passed normally. No abdominal distension.",
      "IV cannula site changed to left forearm, old site showed mild redness.",
    ],
  },
  {
    patient: "Daniel Raju Bhukya",
    department: "Orthopaedics",
    doctorSlot: 0,
    ward: "General Ward",
    bed: "G-08",
    dayOfStay: 6,
    admissionType: "Emergency",
    attendantName: "Kavitha Bhukya (wife)",
    attendantPhone: "9000100023",
    advance: 18000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Pain and inability to bear weight on the right leg after a two-wheeler skid",
      duration: "6 days",
      hopi: "Skidded on a wet road, sustained injury to the right leg. No head injury, no loss of consciousness, no chest or abdominal injury.",
      past: "No comorbidities.",
      diagnosis: "Closed fracture of the shaft of the right tibia",
      plan: "Above-knee POP cast applied after closed reduction. Limb elevation, check X-ray after 48 hours, analgesics, monitor distal neurovascular status. Non-weight bearing mobilisation with walker.",
    },
    vitals: { bp: "126/78", pulse: 82, temp: 98.6, spo2: 99, weight: 72 },
    labs: ["X-Ray Limb / Joint (AP & Lateral)", "Complete Blood Picture (CBP)", "Random Blood Sugar (RBS)"],
    drugs: ["Inj. Tramadol 50 mg", "Tab. Pantoprazole 40 mg", "Tab. Calcium + Vitamin D3 500 mg"],
    nursing: [
      "Cast intact and dry. Toes warm, capillary refill under two seconds, movements present. Pain score 3 out of 10.",
      "Slept well with a single dose of analgesic at midnight. Limb kept elevated on two pillows.",
      "Ambulated in the corridor with a walker, non-weight bearing, tolerated well.",
    ],
  },
  {
    patient: "Shanthi Kumari Adepu",
    department: "General Medicine",
    doctorSlot: 0,
    ward: "General Ward",
    bed: "G-09",
    dayOfStay: 9,
    admissionType: "Emergency",
    attendantName: "Ravi Adepu (son)",
    attendantPhone: "9000100046",
    advance: 25000,
    payer: "Nationwide Health TPA",
    policyNo: "SH/HYD/2026/440918",
    note: {
      complaint: "Reduced urine output and swelling of both feet for one week",
      duration: "7 days",
      hopi: "Progressive decrease in urine output with pedal oedema, nausea and generalised weakness. Took a course of pain killers for knee pain before the symptoms started.",
      past: "Chronic kidney disease stage 3, hypertension for fifteen years, osteoarthritis of both knees.",
      diagnosis: "Acute kidney injury on chronic kidney disease, resolving",
      plan: "Stop nephrotoxic drugs. Strict input–output charting, daily weight, RFT and electrolytes every 48 hours, salt and fluid restriction. Nephrology opinion taken.",
      condition: "Fair",
      pallor: "Present",
      oedema: "Present",
    },
    vitals: { bp: "146/88", pulse: 78, temp: 98.4, spo2: 97, weight: 66 },
    labs: ["Renal Function Test (RFT)", "Serum Electrolytes (Na / K / Cl)", "Complete Blood Picture (CBP)", "Ultrasound Abdomen & Pelvis"],
    drugs: ["Tab. Amlodipine 5 mg", "Inj. Pantoprazole 40 mg", "IV Fluid, Normal Saline 500 ml"],
    nursing: [
      "Urine output 1,450 ml in the last 24 hours, steadily improving. Weight down by 1.2 kg since admission. Pedal oedema reduced.",
      "Comfortable through the night. BP 140/86 at 6 am, medication given as charted.",
      "Salt-restricted diet explained to the attendant again; outside food discouraged.",
    ],
  },
  {
    patient: "Ayaan Khan",
    department: "Paediatrics",
    doctorSlot: 1,
    ward: "General Ward",
    bed: "G-11",
    dayOfStay: 1,
    admissionType: "Emergency",
    attendantName: "Shabana Khan (mother)",
    attendantPhone: "9000100051",
    advance: 10000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Cold, cough and noisy breathing for three days",
      duration: "3 days",
      hopi: "Started as a running nose, progressed to cough and audible wheeze with fast breathing and reduced feeding. No fever spikes at home, no cyanosis.",
      past: "Immunised for age. One similar episode six months ago, treated at home.",
      diagnosis: "Acute bronchiolitis with mild respiratory distress",
      plan: "Admit for oxygen and nebulisation. Nebulisation 6th hourly, maintain hydration, monitor SpO2 and respiratory rate, saline nasal drops before feeds.",
    },
    vitals: { bp: "92/58", pulse: 128, temp: 99.6, spo2: 94, weight: 11 },
    labs: ["Complete Blood Picture (CBP)", "X-Ray Chest PA View"],
    drugs: ["Respule, Levosalbutamol 0.63 mg", "Syrup Paracetamol 125 mg/5 ml"],
    nursing: [
      "Nebulisation given on admission, wheeze reduced. SpO2 96% on room air. Accepting feeds in small quantities.",
    ],
  },
  {
    patient: "Pushpa Latha Gone",
    department: "Orthopaedics",
    doctorSlot: 1,
    ward: "General Ward",
    bed: "G-14",
    dayOfStay: 3,
    admissionType: "Emergency",
    attendantName: "Gone Srinivas (husband)",
    attendantPhone: "9000100040",
    advance: 15000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Pain and deformity of the left wrist after a fall in the bathroom",
      duration: "3 days",
      hopi: "Slipped in the bathroom and fell on an outstretched hand. Immediate pain and swelling over the left wrist with visible deformity. No head injury.",
      past: "Post-menopausal, on no regular medication.",
      diagnosis: "Closed fracture of the distal end of the left radius (Colles type)",
      plan: "Closed reduction done under sedation, below-elbow POP slab applied. Check X-ray taken, alignment acceptable. Limb elevation, finger movements encouraged, DEXA scan advised after discharge.",
    },
    vitals: { bp: "134/82", pulse: 80, temp: 98.4, spo2: 98, weight: 63 },
    labs: ["X-Ray Limb / Joint (AP & Lateral)", "Complete Blood Picture (CBP)", "Serum Electrolytes (Na / K / Cl)"],
    drugs: ["Inj. Tramadol 50 mg", "Tab. Calcium + Vitamin D3 500 mg", "Tab. Pantoprazole 40 mg"],
    nursing: [
      "Slab intact. Fingers warm, movements full, no numbness. Pain well controlled on oral analgesics.",
      "Slept through the night without analgesia. Assisted with morning care.",
    ],
  },

  /* ── Semi-Private (7 of 12) ── */
  {
    patient: "Sailaja Reddy",
    department: "Obstetrics & Gynaecology",
    doctorSlot: 0,
    ward: "Semi-Private",
    bed: "SP-01",
    dayOfStay: 2,
    admissionType: "Planned",
    attendantName: "Mahender Reddy (husband)",
    attendantPhone: "9000100008",
    advance: 25000,
    payer: "Arogya TPA Services",
    policyNo: "MA/2026/415776",
    note: {
      complaint: "Raised blood pressure noted at the antenatal visit at 37 weeks",
      duration: "2 days",
      hopi: "Booked case, second pregnancy. BP recorded 150/96 mmHg at the last visit with trace albumin in urine. No headache, no blurring of vision, no epigastric pain. Fetal movements well perceived.",
      past: "First delivery was a normal vaginal delivery in 2021. No diabetes.",
      diagnosis: "G2 P1 L1 at 37 weeks 4 days with gestational hypertension, for observation",
      plan: "Admit for BP monitoring 4th hourly, daily urine albumin, NST daily, antihypertensives as charted, plan for induction at 38 weeks if BP stays uncontrolled. Paediatrician informed.",
    },
    vitals: { bp: "148/94", pulse: 86, temp: 98.6, spo2: 99, weight: 71 },
    labs: ["Complete Blood Picture (CBP)", "Urine Routine & Microscopy", "Liver Function Test (LFT)", "Ultrasound Abdomen & Pelvis"],
    drugs: ["Tab. Ferrous Sulphate + Folic Acid 100 mg/0.5 mg", "Tab. Calcium + Vitamin D3 500 mg"],
    nursing: [
      "BP 142/88 at 8 am. Fetal heart rate 144 bpm, regular. No headache or visual disturbance reported.",
      "Slept well. Urine albumin trace this morning, sample sent to the lab.",
    ],
  },
  {
    patient: "Mirza Aslam Baig",
    department: "General Medicine",
    doctorSlot: 0,
    ward: "Semi-Private",
    bed: "SP-02",
    dayOfStay: 4,
    admissionType: "Emergency",
    attendantName: "Farhana Baig (wife)",
    attendantPhone: "9000100017",
    advance: 20000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Severe upper abdominal pain radiating to the back with vomiting for two days",
      duration: "2 days",
      hopi: "Boring epigastric pain radiating to the back, partially relieved on leaning forward, with repeated vomiting and inability to take anything orally. History of binge alcohol intake three days ago.",
      past: "Regular alcohol intake for ten years. No diabetes, no hypertension.",
      diagnosis: "Acute pancreatitis, mild, alcohol related",
      plan: "Nil orally, IV fluids, analgesics, proton pump inhibitor. Serum amylase and lipase, ultrasound abdomen. Gradual reintroduction of oral fluids after 48 hours. Alcohol cessation counselling.",
      condition: "Fair",
      pa: "Epigastric tenderness with guarding, bowel sounds sluggish",
    },
    vitals: { bp: "128/80", pulse: 98, temp: 99.0, spo2: 98, weight: 74 },
    labs: ["Liver Function Test (LFT)", "Complete Blood Picture (CBP)", "Ultrasound Abdomen & Pelvis", "Serum Electrolytes (Na / K / Cl)"],
    drugs: ["IV Fluid, Ringer Lactate 500 ml", "Inj. Pantoprazole 40 mg", "Inj. Tramadol 50 mg"],
    nursing: [
      "Started on clear oral liquids this morning, tolerating well. No vomiting in the last 24 hours. Pain score 2 out of 10.",
      "Comfortable night. Input 2,400 ml, output 1,900 ml charted.",
      "Alcohol cessation counselling given along with the attendant.",
    ],
  },
  {
    patient: "Sunitha Reddy Vemula",
    department: "Obstetrics & Gynaecology",
    doctorSlot: 1,
    ward: "Semi-Private",
    bed: "SP-04",
    dayOfStay: 3,
    admissionType: "Planned",
    attendantName: "Rajitha Vemula (mother)",
    attendantPhone: "9000100028",
    advance: 30000,
    payer: "Meridian Software Pvt Ltd",
    policyNo: "DI/EMP/2026/1187",
    note: {
      complaint: "Admitted for elective caesarean section at term; now post-operative day 2",
      duration: "3 days",
      hopi: "Booked primigravida with breech presentation at 39 weeks. Elective LSCS done under spinal anaesthesia. Term live female baby, 3.1 kg, cried immediately after birth.",
      past: "No medical illness. Hypothyroidism on Tab. Thyronorm 50 mcg during pregnancy.",
      diagnosis: "Post LSCS day 2, term live female baby, mother and baby stable",
      plan: "Continue IV antibiotics for 48 hours then switch to oral. Ambulation encouraged, breastfeeding support, wound inspection on day 3, plan discharge on day 4.",
    },
    vitals: { bp: "118/76", pulse: 84, temp: 98.8, spo2: 99, weight: 68 },
    labs: ["Complete Blood Picture (CBP)", "Blood Grouping & Rh Typing", "Random Blood Sugar (RBS)"],
    drugs: ["Inj. Ceftriaxone 1 g", "Tab. Paracetamol 650 mg", "Tab. Ferrous Sulphate + Folic Acid 100 mg/0.5 mg"],
    nursing: [
      "Wound dressing dry and intact. Uterus well contracted, lochia rubra normal. Passing urine freely after catheter removal.",
      "Baby latching well, feeding every two hours. Mother taught correct positioning.",
      "Ambulated to the bathroom with support. Tolerated a normal diet.",
    ],
  },
  {
    patient: "Bhaskar Reddy Kalvala",
    department: "Orthopaedics",
    doctorSlot: 1,
    ward: "Semi-Private",
    bed: "SP-05",
    dayOfStay: 5,
    admissionType: "Planned",
    attendantName: "Madhavi Kalvala (wife)",
    attendantPhone: "9000100019",
    advance: 20000,
    payer: "Nationwide Health TPA",
    policyNo: "SH/HYD/2026/509322",
    note: {
      complaint: "Low back pain radiating to the right leg for three months, worse for two weeks",
      duration: "3 months",
      hopi: "Pain radiating from the lower back to the right calf, aggravated by sitting and forward bending, associated with tingling over the lateral aspect of the foot. No bladder or bowel involvement. Straight leg raise restricted to 40 degrees on the right.",
      past: "No comorbidities. Desk job, long driving hours.",
      diagnosis: "L4-L5 intervertebral disc prolapse with right-sided radiculopathy",
      plan: "Conservative management: bed rest on a firm mattress, analgesics, nerve stabilising medication, physiotherapy from day 3, MRI reviewed. Surgery only if no improvement in two weeks.",
    },
    vitals: { bp: "132/84", pulse: 76, temp: 98.4, spo2: 99, weight: 82 },
    labs: ["X-Ray Limb / Joint (AP & Lateral)", "Complete Blood Picture (CBP)", "Random Blood Sugar (RBS)"],
    drugs: ["Inj. Tramadol 50 mg", "Tab. Pantoprazole 40 mg", "Tab. Calcium + Vitamin D3 500 mg"],
    nursing: [
      "Physiotherapy session completed. Straight leg raise improved to 60 degrees on the right. Pain score 3 out of 10.",
      "Slept well without analgesia. Log-roll technique demonstrated for turning in bed.",
    ],
  },
  {
    patient: "Kavitha Rani Bandaru",
    department: "Obstetrics & Gynaecology",
    doctorSlot: 0,
    ward: "Semi-Private",
    bed: "SP-07",
    dayOfStay: 1,
    admissionType: "Emergency",
    attendantName: "Bandaru Naveen (husband)",
    attendantPhone: "9000100026",
    advance: 15000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Repeated vomiting and inability to retain food for five days",
      duration: "5 days",
      hopi: "Ten to twelve episodes of vomiting per day since the last five days with weight loss of 2 kg and reduced urine output. Amenorrhoea of eleven weeks, urine pregnancy test positive.",
      past: "No previous pregnancy. No medical illness.",
      diagnosis: "Primigravida at 11 weeks with hyperemesis gravidarum",
      plan: "Admit for IV fluids and antiemetics. Nil orally for six hours then small frequent feeds, urine ketones daily, electrolyte correction, obstetric ultrasound for viability.",
    },
    vitals: { bp: "104/66", pulse: 96, temp: 98.6, spo2: 99, weight: 49 },
    labs: ["Complete Blood Picture (CBP)", "Serum Electrolytes (Na / K / Cl)", "Urine Routine & Microscopy", "Ultrasound Abdomen & Pelvis"],
    drugs: ["IV Fluid, Ringer Lactate 500 ml", "Inj. Ondansetron 4 mg", "Inj. Pantoprazole 40 mg"],
    nursing: [
      "No vomiting since admission. IV fluids running at 100 ml per hour. Sipping oral fluids without difficulty.",
    ],
  },
  {
    patient: "Krishna Murthy Sarma",
    department: "General Medicine",
    doctorSlot: 1,
    ward: "Semi-Private",
    bed: "SP-09",
    dayOfStay: 8,
    admissionType: "Emergency",
    attendantName: "Padma Sarma (daughter)",
    attendantPhone: "9000100015",
    advance: 30000,
    payer: "Arogya TPA Services",
    policyNo: "MA/2026/298104",
    note: {
      complaint: "Sudden weakness of the right upper and lower limbs with difficulty speaking",
      duration: "8 days",
      hopi: "Noticed on waking up: unable to lift the right arm, dragging of the right leg and slurred speech. No seizures, no vomiting, no loss of consciousness. Brought to casualty within four hours of onset.",
      past: "Hypertension for twenty years, type 2 diabetes for ten years. Ex-smoker.",
      diagnosis: "Acute left middle cerebral artery territory infarct with right hemiparesis, improving",
      plan: "Antiplatelets, statins, strict BP and sugar control. Physiotherapy twice daily, speech therapy, swallow assessment before oral feeds, DVT prophylaxis. Continue rehabilitation.",
      condition: "Fair",
      cns: "Conscious, obeys commands. Power 4/5 in the right upper limb, 4/5 in the right lower limb. Mild expressive dysphasia.",
    },
    vitals: { bp: "142/86", pulse: 74, temp: 98.4, spo2: 98, weight: 70 },
    labs: ["CT Brain (Plain)", "Lipid Profile", "HbA1c (Glycated Haemoglobin)", "2D Echocardiography"],
    drugs: ["Tab. Amlodipine 5 mg", "Tab. Metformin 500 mg", "Tab. Pantoprazole 40 mg"],
    nursing: [
      "Physiotherapy done in the morning. Power improved, able to grip with the right hand. Assisted to sit at the edge of the bed.",
      "Position changed 2nd hourly overnight. Back care given, no pressure sores. Slept well.",
      "Speech therapist reviewed. Taking semi-solid diet by mouth without choking.",
    ],
  },
  {
    patient: "Joshua Raj Kommu",
    department: "Paediatrics",
    doctorSlot: 0,
    ward: "Semi-Private",
    bed: "SP-11",
    dayOfStay: 2,
    admissionType: "Referred",
    attendantName: "Mary Kommu (mother)",
    attendantPhone: "9000100052",
    advance: 12000,
    payer: "Meridian Software Pvt Ltd",
    policyNo: "DI/EMP/2026/0942",
    note: {
      complaint: "Fever for eight days not responding to oral medication",
      duration: "8 days",
      hopi: "Continuous fever with evening rise, associated with abdominal pain, loss of appetite and lethargy. Treated outside with oral antibiotics for four days without relief. Referred for evaluation.",
      past: "Immunised for age. No previous hospitalisation. Allergic to peanuts.",
      diagnosis: "Enteric fever, for IV antibiotics",
      plan: "Admit. Blood culture before starting antibiotics, IV ceftriaxone, fever charting 4th hourly, soft diet, monitor for abdominal distension.",
    },
    vitals: { bp: "100/64", pulse: 104, temp: 101.2, spo2: 98, weight: 32 },
    labs: ["Complete Blood Picture (CBP)", "Widal Test", "Blood Culture & Sensitivity", "Ultrasound Abdomen & Pelvis"],
    drugs: ["Inj. Ceftriaxone 1 g", "Tab. Paracetamol 650 mg", "IV Fluid, Ringer Lactate 500 ml"],
    nursing: [
      "Temperature down to 99.6°F this morning. Child more active, took breakfast partially. Peanut allergy flagged on the diet card.",
      "Fever spike to 101°F at 1 am, tepid sponging done. Slept afterwards.",
    ],
  },

  /* ── Private (4 of 8) ── */
  {
    patient: "Vijaya Lakshmi Rao",
    department: "Orthopaedics",
    doctorSlot: 0,
    ward: "Private",
    bed: "P-01",
    dayOfStay: 6,
    admissionType: "Planned",
    attendantName: "Srikanth Rao (son)",
    attendantPhone: "9000100012",
    advance: 30000,
    payer: "Nationwide Health TPA",
    policyNo: "SH/HYD/2026/612447",
    note: {
      complaint: "Pain in the right knee with difficulty walking for four years, admitted for knee replacement",
      duration: "4 years",
      hopi: "Progressive pain in the right knee with morning stiffness and inability to squat or climb stairs. Walking distance reduced to fifty metres. Failed conservative management including physiotherapy and intra-articular injections.",
      past: "Hypertension on regular medication. No diabetes.",
      diagnosis: "Primary osteoarthritis of the right knee, post total knee replacement, day 5",
      plan: "Post-operative physiotherapy from day 1, DVT prophylaxis, wound inspection on day 3 and 5, static quadriceps and knee bending exercises, ambulation with a walker. Plan discharge on day 7.",
    },
    vitals: { bp: "136/82", pulse: 78, temp: 98.6, spo2: 98, weight: 76 },
    labs: ["Complete Blood Picture (CBP)", "X-Ray Limb / Joint (AP & Lateral)", "Renal Function Test (RFT)", "Electrocardiogram (ECG)"],
    drugs: ["Inj. Ceftriaxone 1 g", "Inj. Tramadol 50 mg", "Tab. Calcium + Vitamin D3 500 mg"],
    nursing: [
      "Wound inspected and dressed: healthy, no discharge. Knee flexion 80 degrees achieved in physiotherapy. Walked ten metres with a walker.",
      "Comfortable night, one dose of analgesic given at 1 am. Calf soft, no tenderness.",
      "Drain removed yesterday, site dry. Ice application given after physiotherapy.",
    ],
  },
  {
    patient: "Mohammed Abdul Rahman",
    department: "General Medicine",
    doctorSlot: 0,
    ward: "Private",
    bed: "P-02",
    dayOfStay: 4,
    admissionType: "Emergency",
    attendantName: "Sabiha Begum (wife)",
    attendantPhone: "9000100003",
    advance: 25000,
    payer: "Arogya TPA Services",
    policyNo: "MA/2026/377215",
    note: {
      complaint: "Headache with giddiness and very high blood pressure recorded at home",
      duration: "3 days",
      hopi: "Occipital headache with giddiness, BP recorded 200/110 mmHg at a local clinic. No chest pain, no breathlessness, no visual disturbance. Has been irregular with medication for the last two months.",
      past: "Hypertension for eighteen years, chronic kidney disease stage 3. Allergic to penicillin.",
      diagnosis: "Uncontrolled hypertension with chronic kidney disease stage 3",
      plan: "Admit for BP control with oral agents, 4th hourly BP charting, renal function and electrolytes, fundus examination, salt restriction. Penicillin allergy flagged on the chart.",
      condition: "Fair",
    },
    vitals: { bp: "188/104", pulse: 88, temp: 98.4, spo2: 97, weight: 80 },
    labs: ["Renal Function Test (RFT)", "Serum Electrolytes (Na / K / Cl)", "Electrocardiogram (ECG)", "2D Echocardiography"],
    drugs: ["Tab. Amlodipine 5 mg", "Tab. Pantoprazole 40 mg", "IV Fluid, Normal Saline 500 ml"],
    nursing: [
      "BP 152/90 at 8 am, coming down steadily. No headache today. Penicillin allergy band in place.",
      "Slept well. BP 158/94 at 2 am, medication given as charted.",
      "Salt-restricted diet served. Dietician counselled the patient and attendant.",
    ],
  },
  {
    patient: "Divya Sree Pothuri",
    department: "Obstetrics & Gynaecology",
    doctorSlot: 1,
    ward: "Private",
    bed: "P-04",
    dayOfStay: 2,
    admissionType: "Emergency",
    attendantName: "Pothuri Ramesh (husband)",
    attendantPhone: "9000100032",
    advance: 25000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Pain in the abdomen with show since yesterday morning at term",
      duration: "1 day",
      hopi: "Booked primigravida at 39 weeks 2 days. Admitted in early labour, progressed spontaneously and delivered a term live male baby of 2.9 kg by normal vaginal delivery. Third stage uneventful, blood loss minimal.",
      past: "No medical illness. Uneventful antenatal period.",
      diagnosis: "Post normal vaginal delivery day 1, term live male baby, mother and baby stable",
      plan: "Routine postnatal care. Monitor uterine involution and lochia, encourage exclusive breastfeeding, iron and calcium supplementation, plan discharge tomorrow after the baby's paediatric check.",
    },
    vitals: { bp: "112/72", pulse: 82, temp: 98.6, spo2: 99, weight: 64 },
    labs: ["Complete Blood Picture (CBP)", "Blood Grouping & Rh Typing", "Random Blood Sugar (RBS)"],
    drugs: ["Tab. Paracetamol 650 mg", "Tab. Ferrous Sulphate + Folic Acid 100 mg/0.5 mg", "Tab. Calcium + Vitamin D3 500 mg"],
    nursing: [
      "Uterus well contracted, lochia rubra normal in quantity. Passed urine adequately. Baby feeding well.",
      "Comfortable night. Perineal care given, episiotomy site healthy.",
    ],
  },
  {
    patient: "Anil Kumar Reddy",
    department: "General Medicine",
    doctorSlot: 1,
    ward: "Private",
    bed: "P-06",
    dayOfStay: 3,
    admissionType: "Emergency",
    attendantName: "Swathi Reddy (wife)",
    attendantPhone: "9000100029",
    advance: 20000,
    payer: "Meridian Software Pvt Ltd",
    policyNo: "DI/EMP/2026/2231",
    note: {
      complaint: "High-grade fever with severe body pains for three days",
      duration: "3 days",
      hopi: "Fever up to 104°F with chills, severe backache, headache behind the eyes and one episode of vomiting. NS1 antigen positive at an outside laboratory. No bleeding, urine output adequate.",
      past: "No diabetes, no hypertension.",
      diagnosis: "Dengue fever, NS1 antigen positive, under observation for thrombocytopenia",
      plan: "Admit for monitoring. IV fluids, platelet count and haematocrit twice daily, strict input–output charting, avoid NSAIDs, watch for warning signs.",
      condition: "Fair",
    },
    vitals: { bp: "118/74", pulse: 94, temp: 102.2, spo2: 98, weight: 79 },
    labs: ["Complete Blood Picture (CBP)", "Dengue NS1 Antigen", "Liver Function Test (LFT)", "Serum Electrolytes (Na / K / Cl)"],
    drugs: ["IV Fluid, Ringer Lactate 500 ml", "Tab. Paracetamol 650 mg", "Inj. Ondansetron 4 mg"],
    nursing: [
      "Platelet count 96,000/cumm this morning. No bleeding manifestations. Oral intake adequate.",
      "Fever spike to 102°F at 4 am, tepid sponging done. Haematocrit stable.",
    ],
  },

  /* ── ICU (4 of 6) ── */
  {
    patient: "Satyanarayana Murthy Ghanta",
    department: "General Medicine",
    doctorSlot: 0,
    ward: "ICU",
    bed: "ICU-01",
    dayOfStay: 5,
    admissionType: "Emergency",
    attendantName: "Ghanta Rajesh (son)",
    attendantPhone: "9000100056",
    advance: 30000,
    payer: "Nationwide Health TPA",
    policyNo: "SH/HYD/2026/188650",
    note: {
      complaint: "Fever with burning urine and altered behaviour for two days",
      duration: "2 days",
      hopi: "Fever with chills, burning micturition and reduced urine output, followed by drowsiness and irrelevant talk. Brought to casualty in a hypotensive state requiring inotropic support.",
      past: "Benign prostatic hyperplasia, type 2 diabetes for fifteen years, hypertension.",
      diagnosis: "Septic shock secondary to urosepsis, on inotropic support, improving",
      plan: "ICU care. Broad spectrum IV antibiotics after cultures, inotropes tapering, strict input–output charting, hourly urine output, glycaemic control with insulin infusion, daily cultures reviewed.",
      condition: "Ill-looking",
      cns: "Drowsy but arousable, obeys simple commands, no focal deficit",
    },
    vitals: { bp: "100/60", pulse: 106, temp: 100.6, spo2: 95, weight: 62 },
    labs: ["Blood Culture & Sensitivity", "Renal Function Test (RFT)", "Complete Blood Picture (CBP)", "C-Reactive Protein (CRP)"],
    drugs: ["Inj. Ceftriaxone 1 g", "IV Fluid, Normal Saline 500 ml", "Inj. Insulin, Human Regular 40 IU/ml"],
    nursing: [
      "Inotrope reduced to 4 ml per hour. Urine output 60 ml per hour. Sensorium improving, recognising family.",
      "Position changed 2nd hourly. Foley catheter care given. Blood sugar 172 mg/dL at 4 am, insulin infusion adjusted.",
      "Ryle's tube feeds tolerated, no aspiration. Oral hygiene done twice.",
    ],
  },
  {
    patient: "Meenakshi Sundari",
    department: "General Medicine",
    doctorSlot: 1,
    ward: "ICU",
    bed: "ICU-02",
    dayOfStay: 2,
    admissionType: "Emergency",
    attendantName: "Sundari Kalyan (son)",
    attendantPhone: "9000100030",
    advance: 30000,
    payer: "Arogya TPA Services",
    policyNo: "MA/2026/501338",
    note: {
      complaint: "Severe chest pain with sweating for four hours",
      duration: "4 hours",
      hopi: "Central chest heaviness radiating to the left arm and jaw, associated with profuse sweating and vomiting. ECG showed ST elevation in the inferior leads. Thrombolysed in casualty within the window period.",
      past: "Type 2 diabetes for twelve years, dyslipidaemia. No previous cardiac events.",
      diagnosis: "Acute inferior wall myocardial infarction, post thrombolysis",
      plan: "ICU monitoring with continuous cardiac monitoring. Dual antiplatelets, statin, beta blocker as tolerated, serial ECG and troponin, 2D echo done. Cardiology opinion for coronary angiogram after 48 hours.",
      condition: "Fair",
      cvs: "S1 S2 heard, no murmur, JVP not raised",
    },
    vitals: { bp: "124/78", pulse: 72, temp: 98.4, spo2: 97, weight: 65 },
    labs: ["Electrocardiogram (ECG)", "2D Echocardiography", "Lipid Profile", "Complete Blood Picture (CBP)"],
    drugs: ["Inj. Pantoprazole 40 mg", "Tab. Metformin 500 mg", "Tab. Paracetamol 650 mg"],
    nursing: [
      "No further chest pain. Continuous cardiac monitoring: sinus rhythm, rate 72 per minute. Chest lead ECG taken and shown to duty doctor.",
      "Slept well. Absolute bed rest maintained, back care given, bed pan used.",
    ],
  },
  {
    patient: "Aarav Reddy Kalluri",
    department: "Paediatrics",
    doctorSlot: 0,
    ward: "ICU",
    bed: "ICU-04",
    dayOfStay: 12,
    admissionType: "Referred",
    attendantName: "Deepika Kalluri (mother)",
    attendantPhone: "9000100047",
    advance: 30000,
    payer: "Nationwide Health TPA",
    policyNo: "SH/HYD/2026/223709",
    note: {
      complaint: "Fever, fast breathing and refusal of feeds in an eight-month-old infant",
      duration: "12 days",
      hopi: "Referred from a nursing home with fever, cough and severe respiratory distress requiring oxygen. Chest X-ray showed bilateral patchy consolidation. Required non-invasive ventilation for the first four days, now on nasal prong oxygen.",
      past: "Term normal delivery, birth weight 2.8 kg. Immunised for age. No previous admissions.",
      diagnosis: "Severe bronchopneumonia with respiratory distress, improving",
      plan: "Continue IV antibiotics for a total of fourteen days. Oxygen weaning as tolerated, nebulisation 6th hourly, chest physiotherapy, nutritional support, daily weight monitoring.",
    },
    vitals: { bp: "88/54", pulse: 132, temp: 99.4, spo2: 95, weight: 8 },
    labs: ["Complete Blood Picture (CBP)", "X-Ray Chest PA View", "C-Reactive Protein (CRP)", "Blood Culture & Sensitivity"],
    drugs: ["Inj. Ceftriaxone 1 g", "Respule, Levosalbutamol 0.63 mg", "Syrup Paracetamol 125 mg/5 ml"],
    nursing: [
      "Oxygen reduced to 1 litre per minute, SpO2 maintaining 96%. Accepting expressed breast milk well. Weight gain of 200 g since last week.",
      "Nebulisation and chest physiotherapy given 6th hourly overnight. Two episodes of cough, no desaturation.",
      "Mother allowed for kangaroo care in the evening. Feeding chart maintained.",
    ],
  },
  {
    patient: "Nagarjuna Rao Bollam",
    department: "General Medicine",
    doctorSlot: 1,
    ward: "ICU",
    bed: "ICU-05",
    dayOfStay: 7,
    admissionType: "Emergency",
    attendantName: "Bollam Lavanya (wife)",
    attendantPhone: "9000100037",
    advance: 30000,
    payer: "Cash",
    policyNo: null,
    note: {
      complaint: "Vomiting, abdominal pain and drowsiness for one day",
      duration: "1 day",
      hopi: "Stopped insulin four days ago on his own. Developed repeated vomiting, abdominal pain and rapid deep breathing followed by drowsiness. Blood sugar on admission was 486 mg/dL with urine ketones 3+.",
      past: "Type 1 diabetes since the age of nineteen, on insulin. No other illness.",
      diagnosis: "Diabetic ketoacidosis, resolved, transitioning to subcutaneous insulin",
      plan: "Insulin infusion until the anion gap closed, now on subcutaneous insulin. Hourly blood sugar initially, then 4th hourly. Electrolyte correction, hydration, diabetic education before discharge.",
      condition: "Fair",
    },
    vitals: { bp: "122/76", pulse: 88, temp: 98.6, spo2: 98, weight: 71 },
    labs: ["Random Blood Sugar (RBS)", "Serum Electrolytes (Na / K / Cl)", "Renal Function Test (RFT)", "HbA1c (Glycated Haemoglobin)"],
    drugs: ["Inj. Insulin, Human Regular 40 IU/ml", "IV Fluid, Normal Saline 500 ml", "Inj. Pantoprazole 40 mg"],
    nursing: [
      "Blood sugar profile 148 / 176 / 162 mg/dL today. Urine ketones negative. Taking a full diabetic diet.",
      "Comfortable night. Blood sugar 154 mg/dL at 4 am. Insulin given as per the sliding scale.",
      "Diabetic educator counselled the patient and wife on insulin technique and sick-day rules.",
    ],
  },
];

/* ══════════════════════════════════════════════════════════════════════════
 * 6. TODAY'S OPD QUEUE — 12 encounters, mixed statuses, all four departments.
 * Listed oldest arrival first; the queue reads as a real morning clinic.
 * ══════════════════════════════════════════════════════════════════════════ */

type OpdSeed = {
  patient: string;
  department: Department;
  doctorSlot: number;
  status: "waiting" | "vitals_done" | "consulted" | "admission_advised";
  payer: string;
  policyNo: string | null;
  complaint: string;
  vitals?: VitalsSeed;
  note?: NoteInput;
  labs?: string[];
  drugs?: string[];
};

const OPD_QUEUE: OpdSeed[] = [
  {
    patient: "Venkateswara Rao Peddi",
    department: "General Medicine",
    doctorSlot: 0,
    status: "consulted",
    payer: "Cash",
    policyNo: null,
    complaint: "Review for hypertension and high cholesterol",
    vitals: { bp: "144/86", pulse: 76, temp: 98.4, spo2: 98, weight: 74 },
    note: {
      complaint: "Routine review for hypertension and dyslipidaemia, occasional giddiness on standing",
      duration: "3 months",
      hopi: "On the same antihypertensive for three years. Reports occasional giddiness on standing up quickly, no chest pain, no breathlessness on exertion, no palpitations. Walks thirty minutes daily.",
      past: "Hypertension for nine years. Dyslipidaemia on statin.",
      diagnosis: "Essential hypertension, suboptimally controlled, with dyslipidaemia",
      plan: "Increase the antihypertensive dose. Repeat lipid profile and renal function today. Salt restriction reinforced, home BP charting twice daily, review after two weeks with reports.",
    },
    labs: ["Lipid Profile", "Renal Function Test (RFT)", "Electrocardiogram (ECG)"],
    drugs: ["Tab. Amlodipine 5 mg"],
  },
  {
    patient: "Rukhsana Begum",
    department: "General Medicine",
    doctorSlot: 1,
    status: "admission_advised",
    payer: "Arogya TPA Services",
    policyNo: "MA/2026/460027",
    complaint: "Fever with vomiting for three days",
    vitals: { bp: "100/64", pulse: 104, temp: 102.4, spo2: 97, weight: 58 },
    note: {
      complaint: "High-grade fever with chills and repeated vomiting for three days",
      duration: "3 days",
      hopi: "Fever up to 103°F not settling with oral medication, six episodes of vomiting today, unable to retain oral fluids. Generalised weakness with reduced urine output. No burning micturition, no loose stools.",
      past: "Type 2 diabetes for six years on Tab. Metformin.",
      diagnosis: "Acute febrile illness with dehydration, dengue and enteric fever to be ruled out",
      plan: "Advise admission for IV fluids, antiemetics and investigation of the fever. CBP, dengue NS1, Widal and urine routine sent from OPD. Explained to the patient and attendant.",
      condition: "Ill-looking",
    },
    labs: ["Complete Blood Picture (CBP)", "Dengue NS1 Antigen", "Widal Test", "Urine Routine & Microscopy"],
    drugs: ["Inj. Ondansetron 4 mg", "Tab. Paracetamol 650 mg"],
  },
  {
    patient: "Sravanthi Yalamanchili",
    department: "Obstetrics & Gynaecology",
    doctorSlot: 0,
    status: "consulted",
    payer: "Meridian Software Pvt Ltd",
    policyNo: "DI/EMP/2026/1774",
    complaint: "Antenatal check-up at 28 weeks",
    vitals: { bp: "118/74", pulse: 84, temp: 98.6, spo2: 99, weight: 66 },
    note: {
      complaint: "Routine antenatal visit at 28 weeks, no complaints",
      duration: "28 weeks",
      diagnosis: "G1 at 28 weeks 2 days, single live intrauterine gestation, cephalic presentation, antenatal period uneventful",
      hopi: "Fetal movements well perceived. No pain abdomen, no bleeding or leaking per vaginum, no headache or blurring of vision. Taking iron and calcium regularly.",
      past: "No medical illness. First pregnancy.",
      plan: "Continue iron, calcium and protein supplements. Oral glucose challenge test and a growth scan today. Tetanus booster given. Review after four weeks or earlier if any warning sign.",
    },
    labs: ["Complete Blood Picture (CBP)", "Random Blood Sugar (RBS)", "Ultrasound Abdomen & Pelvis"],
    drugs: ["Tab. Ferrous Sulphate + Folic Acid 100 mg/0.5 mg", "Tab. Calcium + Vitamin D3 500 mg"],
  },
  {
    patient: "Abdul Kareem Siddiqui",
    department: "Orthopaedics",
    doctorSlot: 0,
    status: "admission_advised",
    payer: "Nationwide Health TPA",
    policyNo: "SH/HYD/2026/703118",
    complaint: "Fall at home, unable to bear weight on the right hip",
    vitals: { bp: "150/88", pulse: 90, temp: 98.6, spo2: 97, weight: 68 },
    note: {
      complaint: "Pain in the right hip with inability to stand after a fall at home this morning",
      duration: "1 day",
      hopi: "Slipped while getting up from a floor mat and fell on the right side. Immediate pain in the right hip, unable to bear weight or lift the leg. Right lower limb shortened and externally rotated. No head injury.",
      past: "Hypertension on regular medication. Type 2 diabetes for eight years.",
      diagnosis: "Fracture of the neck of the right femur",
      plan: "Advise admission for hemiarthroplasty. Pre-anaesthetic evaluation, cardiac clearance, X-ray pelvis with both hips and chest X-ray, cross-match two units. Skin traction and analgesia meanwhile.",
    },
    labs: ["X-Ray Limb / Joint (AP & Lateral)", "Complete Blood Picture (CBP)", "Random Blood Sugar (RBS)", "Electrocardiogram (ECG)"],
    drugs: ["Inj. Tramadol 50 mg", "Tab. Pantoprazole 40 mg"],
  },
  {
    patient: "Zoya Fatima",
    department: "Paediatrics",
    doctorSlot: 1,
    status: "vitals_done",
    payer: "Cash",
    policyNo: null,
    complaint: "Fever with cough for two days",
    vitals: { bp: "94/60", pulse: 112, temp: 100.8, spo2: 98, weight: 19 },
  },
  {
    patient: "Uday Kiran Muppidi",
    department: "Orthopaedics",
    doctorSlot: 1,
    status: "vitals_done",
    payer: "Meridian Software Pvt Ltd",
    policyNo: "DI/EMP/2026/3055",
    complaint: "Low back pain after lifting a heavy load at the gym",
    vitals: { bp: "126/78", pulse: 74, temp: 98.4, spo2: 99, weight: 81 },
  },
  {
    patient: "Grace Rani Samuel",
    department: "General Medicine",
    doctorSlot: 0,
    status: "vitals_done",
    payer: "Cash",
    policyNo: null,
    complaint: "Giddiness and tiredness for one week",
    vitals: { bp: "106/68", pulse: 88, temp: 98.6, spo2: 98, weight: 52 },
  },
  {
    patient: "Aaradhya Chowdary",
    department: "Paediatrics",
    doctorSlot: 0,
    status: "vitals_done",
    payer: "Arogya TPA Services",
    policyNo: "MA/2026/512884",
    complaint: "Loose stools since this morning",
    vitals: { bp: "90/58", pulse: 118, temp: 99.6, spo2: 99, weight: 15 },
  },
  {
    patient: "Sai Teja Kondapalli",
    department: "Orthopaedics",
    doctorSlot: 0,
    status: "waiting",
    payer: "Cash",
    policyNo: null,
    complaint: "Right ankle twisted while playing cricket yesterday",
  },
  {
    patient: "Sameena Banu",
    department: "Obstetrics & Gynaecology",
    doctorSlot: 1,
    status: "waiting",
    payer: "Cash",
    policyNo: null,
    complaint: "Irregular menstrual cycles for three months",
  },
  {
    patient: "Vihaan Kotha",
    department: "Paediatrics",
    doctorSlot: 1,
    status: "waiting",
    payer: "Cash",
    policyNo: null,
    complaint: "Cold and cough for four days, not eating well",
  },
  {
    patient: "Jyothi Lakshmi Nalla",
    department: "General Medicine",
    doctorSlot: 1,
    status: "waiting",
    payer: "Nationwide Health TPA",
    policyNo: "SH/HYD/2026/366401",
    complaint: "Burning sensation in both feet, wants a sugar check",
  },
];

/* ══════════════════════════════════════════════════════════════════════════
 * 7. DISCHARGED & BILLED — 3 complete encounters for bill history.
 * One cash, one TPA in a Private bed (room-rent differential is visible on the
 * bill), one corporate at zero copay.
 * ══════════════════════════════════════════════════════════════════════════ */

type BillItem = { name: string; qty: number };

type DischargeSeed = {
  patient: string;
  department: Department;
  doctorSlot: number;
  ward: string;
  bed: string;
  /** Bed-days billed. */
  days: number;
  dischargedDaysAgo: number;
  admissionType: string;
  attendantName: string;
  attendantPhone: string;
  advance: number;
  payer: string;
  policyNo: string | null;
  dischargeType: string;
  note: NoteInput;
  summary: {
    diagnosis: string;
    procedures: string;
    course_in_hospital: string;
    condition_at_discharge: string;
    discharge_medication: string;
    follow_up_advice: string;
  };
  /** Lab orders — each becomes one Laboratory bill line and one posting. */
  labs: string[];
  drugs: string[];
  procedures: BillItem[];
  pharmacy: BillItem[];
  nursing: BillItem[];
  other: BillItem[];
};

const DISCHARGES: DischargeSeed[] = [
  {
    patient: "Karthik Reddy Sangepu",
    department: "General Medicine",
    doctorSlot: 0,
    ward: "General Ward",
    bed: "G-04",
    days: 5,
    dischargedDaysAgo: 8,
    admissionType: "Emergency",
    attendantName: "Swetha Sangepu (wife)",
    attendantPhone: "9000100035",
    advance: 15000,
    payer: "Cash",
    policyNo: null,
    dischargeType: "Normal Discharge",
    note: {
      complaint: "High-grade fever with severe body pains and headache for four days",
      duration: "4 days",
      hopi: "Fever of sudden onset up to 103°F with chills, severe myalgia and retro-orbital pain. Two episodes of vomiting. No bleeding from any site, urine output adequate. NS1 antigen positive at an outside laboratory.",
      past: "No diabetes, no hypertension, no previous hospitalisation.",
      diagnosis: "Dengue fever with thrombocytopenia",
      plan: "Admit for monitoring. IV fluids, platelet count twice daily, strict input–output charting, avoid NSAIDs, watch for warning signs.",
      condition: "Fair",
    },
    summary: {
      diagnosis: "Dengue fever with thrombocytopenia (NS1 antigen positive)",
      procedures: "Nil. Managed conservatively.",
      course_in_hospital:
        "Admitted with a four-day history of high-grade fever, severe myalgia and retro-orbital pain. Dengue NS1 antigen was positive. Platelet count fell to a nadir of 62,000/cumm on the second day of admission and recovered to 1,42,000/cumm by the fifth day. He was managed with intravenous fluids, antipyretics and twice-daily platelet and haematocrit monitoring. There were no bleeding manifestations and no warning signs at any point. He became afebrile from the third day and tolerated a normal diet thereafter.",
      condition_at_discharge:
        "Afebrile for 48 hours, haemodynamically stable, tolerating orally, platelet count 1,42,000/cumm, urine output adequate.",
      discharge_medication:
        "Tab. Paracetamol 650 mg SOS for fever (maximum three times a day). Tab. Pantoprazole 40 mg once daily before breakfast for 5 days. Plenty of oral fluids and coconut water.",
      follow_up_advice:
        "Review in the General Medicine OPD after 5 days with a repeat complete blood picture. Report immediately for bleeding gums, black stools, severe abdominal pain, persistent vomiting or reduced urine output. Avoid ibuprofen and other pain killers.",
    },
    labs: [
      "Complete Blood Picture (CBP)",
      "Complete Blood Picture (CBP)",
      "Dengue NS1 Antigen",
      "Liver Function Test (LFT)",
      "Serum Electrolytes (Na / K / Cl)",
      "Urine Routine & Microscopy",
      "C-Reactive Protein (CRP)",
    ],
    drugs: ["IV Fluid, Ringer Lactate 500 ml", "Tab. Paracetamol 650 mg", "Inj. Pantoprazole 40 mg", "Inj. Ondansetron 4 mg"],
    procedures: [],
    pharmacy: [
      { name: "IV Fluid, Ringer Lactate 500 ml", qty: 10 },
      { name: "Inj. Pantoprazole 40 mg (vial)", qty: 10 },
      { name: "Inj. Ondansetron 4 mg (ampoule)", qty: 6 },
      { name: "Tab. Paracetamol 650 mg (strip of 15)", qty: 2 },
    ],
    nursing: [
      { name: "IV Cannulation", qty: 2 },
      { name: "Nursing Care, per day", qty: 5 },
    ],
    other: [{ name: "Attendant Meal Pass (per day)", qty: 5 }],
  },
  {
    patient: "Prabhakar Rao Deshmukh",
    department: "Orthopaedics",
    doctorSlot: 0,
    ward: "Private",
    bed: "P-03",
    days: 6,
    dischargedDaysAgo: 5,
    admissionType: "Emergency",
    attendantName: "Shalini Deshmukh (wife)",
    attendantPhone: "9000100013",
    advance: 30000,
    payer: "Nationwide Health TPA",
    policyNo: "SH/HYD/2026/771204",
    dischargeType: "Normal Discharge",
    note: {
      complaint: "Pain and deformity of the right thigh after a road traffic accident",
      duration: "1 day",
      hopi: "Hit by a two-wheeler while crossing the road. Sustained an injury to the right thigh with immediate pain, swelling and inability to move the limb. No head injury, no loss of consciousness, no chest or abdominal injury.",
      past: "Hypertension for six years on regular medication. No diabetes.",
      diagnosis: "Closed fracture of the shaft of the right femur",
      plan: "Admit for open reduction and internal fixation with an intramedullary interlocking nail. Pre-anaesthetic evaluation, cross-match two units, skin traction and analgesia until surgery.",
    },
    summary: {
      diagnosis: "Closed fracture of the shaft of the right femur (road traffic accident)",
      procedures:
        "Open reduction and internal fixation of the right femur with an intramedullary interlocking nail, performed under spinal anaesthesia on the second day of admission.",
      course_in_hospital:
        "Admitted through casualty after a road traffic accident with a closed fracture of the right femoral shaft. Distal neurovascular status was intact on arrival. Skin traction and analgesia were given and pre-anaesthetic clearance obtained. Intramedullary interlocking nailing was performed on the second day of admission; intra-operative blood loss was minimal and no transfusion was required. Post-operative recovery was uneventful. Static quadriceps and ankle pump exercises were started on the first post-operative day and partial weight bearing with a walker from the third. The wound remained healthy with no signs of infection and the check X-ray showed satisfactory implant position and alignment.",
      condition_at_discharge:
        "Afebrile and haemodynamically stable. Wound healthy with sutures intact and no discharge. Ambulating with a walker with partial weight bearing. Distal neurovascular status intact.",
      discharge_medication:
        "Tab. Amoxicillin + Clavulanate 625 mg twice daily for 5 days. Tab. Pantoprazole 40 mg once daily before breakfast for 10 days. Tab. Paracetamol 650 mg three times a day for 5 days, then SOS. Tab. Calcium with Vitamin D3 once daily for 3 months.",
      follow_up_advice:
        "Suture removal on the twelfth post-operative day in the Orthopaedics OPD. Review with an X-ray of the right femur (AP and lateral) at 6 weeks. Continue static quadriceps, ankle pump and knee bending exercises at home. Partial weight bearing with a walker only; no squatting or cross-legged sitting. Report for increasing pain, fever or discharge from the wound.",
    },
    labs: [
      "X-Ray Limb / Joint (AP & Lateral)",
      "X-Ray Limb / Joint (AP & Lateral)",
      "Complete Blood Picture (CBP)",
      "Blood Grouping & Rh Typing",
      "Renal Function Test (RFT)",
      "HbA1c (Glycated Haemoglobin)",
      "Electrocardiogram (ECG)",
      "X-Ray Chest PA View",
    ],
    drugs: ["Inj. Ceftriaxone 1 g", "Inj. Tramadol 50 mg", "Tab. Pantoprazole 40 mg", "Tab. Calcium + Vitamin D3 500 mg", "Tab. Amoxicillin + Clavulanate 625 mg"],
    procedures: [{ name: "ORIF with Intramedullary Interlocking Nail, Femur", qty: 1 }],
    pharmacy: [
      { name: "Inj. Ceftriaxone 1 g (vial)", qty: 12 },
      { name: "Inj. Tramadol 50 mg (ampoule)", qty: 10 },
      { name: "IV Fluid, Ringer Lactate 500 ml", qty: 8 },
      { name: "Tab. Pantoprazole 40 mg (strip of 10)", qty: 2 },
      { name: "Tab. Calcium + Vitamin D3 (strip of 15)", qty: 2 },
    ],
    nursing: [
      { name: "IV Cannulation", qty: 2 },
      { name: "Surgical Dressing, Large", qty: 4 },
      { name: "Urinary Catheterisation", qty: 1 },
      { name: "Nursing Care, per day", qty: 6 },
    ],
    other: [{ name: "Attendant Meal Pass (per day)", qty: 6 }],
  },
  {
    patient: "Ayesha Sultana",
    department: "Obstetrics & Gynaecology",
    doctorSlot: 0,
    ward: "Semi-Private",
    bed: "SP-03",
    days: 4,
    dischargedDaysAgo: 3,
    admissionType: "Planned",
    attendantName: "Mohammed Rizwan (husband)",
    attendantPhone: "9000100014",
    advance: 25000,
    payer: "Meridian Software Pvt Ltd",
    policyNo: "DI/EMP/2026/0876",
    dischargeType: "Normal Discharge",
    note: {
      complaint: "Amenorrhoea of nine months, admitted for elective caesarean section",
      duration: "39 weeks",
      hopi: "Booked case with a previous caesarean section. Antenatal period uneventful, no hypertension or gestational diabetes. Fetal movements well perceived, no pain abdomen, no bleeding or leaking per vaginum.",
      past: "Previous LSCS in 2022 for fetal distress. No medical illness.",
      diagnosis: "G2 P1 L1 at 39 weeks with previous LSCS, for elective repeat caesarean section",
      plan: "Admit for elective LSCS. Pre-anaesthetic evaluation, cross-match one unit, paediatrician informed, consent obtained. Continue iron and calcium.",
    },
    summary: {
      diagnosis:
        "G2 P1 L1 at 39 weeks of gestation with a previous lower segment caesarean section, delivered by elective repeat LSCS. Term live female baby, 2.9 kg.",
      procedures: "Elective lower segment caesarean section under spinal anaesthesia.",
      course_in_hospital:
        "Admitted electively at 39 weeks with a previous caesarean section. Pre-operative evaluation was unremarkable with a haemoglobin of 11.4 g/dL. Elective lower segment caesarean section was performed under spinal anaesthesia and a term live female baby weighing 2.9 kg was delivered, who cried immediately and was handed over to the paediatrician. Intra-operative blood loss was minimal. The post-operative period was uneventful, the catheter was removed on the first day, she was ambulated the same evening and started on orals. The wound was inspected on the third day and found healthy. Breastfeeding was established and the baby remained stable throughout.",
      condition_at_discharge:
        "Afebrile, pulse and blood pressure stable. Uterus well contracted, lochia normal. Wound healthy and dry. Lactation established, baby feeding well and passing urine and stools normally.",
      discharge_medication:
        "Tab. Amoxicillin + Clavulanate 625 mg twice daily for 5 days. Tab. Paracetamol 650 mg three times a day for 3 days, then SOS. Tab. Iron with Folic Acid once daily for 3 months. Tab. Calcium with Vitamin D3 once daily for 3 months.",
      follow_up_advice:
        "Review in the Obstetrics & Gynaecology OPD after 7 days for a wound check. Exclusive breastfeeding for 6 months; no water, honey or top feeds. Baby's immunisation as per the schedule, next due at 6 weeks. No heavy lifting for 6 weeks. Report for fever, foul-smelling discharge, heavy bleeding or wound discharge.",
    },
    labs: [
      "Complete Blood Picture (CBP)",
      "Blood Grouping & Rh Typing",
      "Urine Routine & Microscopy",
      "Random Blood Sugar (RBS)",
      "Ultrasound Abdomen & Pelvis",
      "Complete Blood Picture (CBP)",
    ],
    drugs: ["Inj. Ceftriaxone 1 g", "Tab. Paracetamol 650 mg", "Tab. Ferrous Sulphate + Folic Acid 100 mg/0.5 mg", "Tab. Calcium + Vitamin D3 500 mg", "Tab. Amoxicillin + Clavulanate 625 mg"],
    procedures: [{ name: "Lower Segment Caesarean Section (LSCS)", qty: 1 }],
    pharmacy: [
      { name: "Inj. Ceftriaxone 1 g (vial)", qty: 8 },
      { name: "IV Fluid, Ringer Lactate 500 ml", qty: 6 },
      { name: "Tab. Paracetamol 650 mg (strip of 15)", qty: 2 },
      { name: "Tab. Iron + Folic Acid (strip of 10)", qty: 3 },
      { name: "Tab. Calcium + Vitamin D3 (strip of 15)", qty: 2 },
    ],
    nursing: [
      { name: "IV Cannulation", qty: 1 },
      { name: "Urinary Catheterisation", qty: 1 },
      { name: "Surgical Dressing, Large", qty: 2 },
      { name: "Nursing Care, per day", qty: 4 },
    ],
    other: [{ name: "Attendant Meal Pass (per day)", qty: 4 }],
  },
];

/* ══════════════════════════════════════════════════════════════════════════
 * INSERT LOGIC — foreign-key-safe order, all synchronous (better-sqlite3).
 * ══════════════════════════════════════════════════════════════════════════ */

export async function seedDemoData(db: Db): Promise<void> {
  const now = new Date();

  /* ── Service master ────────────────────────────────────────────────────── */
  await db.insert(s.service)
        .values(SERVICES.map((x) => ({ name: x.name, category: x.category, rate: x.rate })));

  /* ── Patients ──────────────────────────────────────────────────────────── */
  await db.insert(s.patient)
        .values(
          PATIENTS.map((p, i) => {
            const createdAt = registeredAt(now, i);
            return {
              // Numbered as the front desk numbers a registration: the year is
              // the IST year of the registration itself (formatUhid).
              uhid: formatUhid(i + 1, createdAt),
              name: p.name,
              age: p.age,
              sex: p.sex,
              phone: p.phone,
              // With its city's PIN code (fictional addresses, real PIN areas).
              address: withPinCode(p.address, i),
              bloodGroup: p.bloodGroup,
              allergies: p.allergies,
              createdAt,
            };
          })
        );

  /* ── Reference rows created by the structural seed ─────────────────────── */
  const patientRows = await db.select().from(s.patient);
  const patientIdByName = new Map(patientRows.map((p) => [p.name, p.id]));
  const pid = (name: string): number => {
    const id = patientIdByName.get(name);
    if (id === undefined) throw new Error(`demo seed: no patient named "${name}"`);
    return id;
  };

  const consultantRows = await db.select().from(s.consultant);
  const doctorFor = (department: Department, slot: number) => {
    const list = consultantRows.filter((c) => c.department === department);
    if (list.length === 0) throw new Error(`demo seed: no consultant in "${department}"`);
    return list[slot % list.length];
  };

  const wardRows = await db.select().from(s.ward);
  const wardByName = new Map(wardRows.map((w) => [w.name, w]));
  const wardOf = (name: string) => {
    const w = wardByName.get(name);
    if (!w) throw new Error(`demo seed: no ward named "${name}"`);
    return w;
  };

  const bedRows = await db.select().from(s.bed);
  const bedByNumber = new Map(bedRows.map((b) => [b.bedNumber, b]));
  const bedOf = (bedNumber: string) => {
    const b = bedByNumber.get(bedNumber);
    if (!b) throw new Error(`demo seed: no bed numbered "${bedNumber}"`);
    return b;
  };

  const payerRows = await db.select().from(s.payer);
  const payerByName = new Map(payerRows.map((p) => [p.name, p]));
  const payerOf = (name: string) => {
    const p = payerByName.get(name);
    if (!p) throw new Error(`demo seed: no payer named "${name}"`);
    return p;
  };

  const userRows = await db.select().from(s.appUser);
  /**
   * Who signed a seeded note: the doctor login linked to that consultant (the
   * demo has one per specialty's first consultant). A note of a consultant
   * with no login records no signer ("Signer not recorded") rather than
   * credit a doctor from another department with it.
   */
  const signerFor = (consultantId: number): number | null =>
    userRows.find((u) => u.role === "doctor" && u.consultantId === consultantId)?.id ?? null;
  /**
   * Who recorded a seeded vitals set or nursing note: the demo's one nurse
   * login, as the app records the signed-in nurse on every one it writes
   * (recordOpdVitals, addWardVitals, addNursingNote).
   */
  const nurseId = userRows.find((u) => u.role === "nurse")?.id ?? null;

  /* ── 24 inpatients ─────────────────────────────────────────────────────── */

  /** Admission clock time, rotated so the ward does not look batch-created. */
  const ADMIT_HOUR = [6, 9, 11, 14, 16, 19, 21, 23];
  const ADMIT_MINUTE = [10, 25, 40, 55, 5];

  /**
   * A patient on day 1 of stay was admitted today — so the rotated clock time
   * has to be pulled back if that hour has not arrived yet, otherwise a demo
   * shown in the morning would show someone admitted this evening.
   */
  const admissionTimestamp = (dayOfStay: number, idx: number): Date => {
    const at = dayAt(
      now,
      dayOfStay - 1,
      ADMIT_HOUR[idx % ADMIT_HOUR.length],
      ADMIT_MINUTE[idx % ADMIT_MINUTE.length]
    );
    if (at.getTime() <= now.getTime() - 30 * MIN) return at;
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const pulledBack = Math.max(dayStart, now.getTime() - (3 + (idx % 4)) * HOUR);
    return new Date(Math.floor(pulledBack / (5 * MIN)) * (5 * MIN));
  };

  for (const [idx, a] of ADMISSIONS.entries()) {
    const doctor = doctorFor(a.department, a.doctorSlot);
    const bed = bedOf(a.bed);
    const admittedAt = admissionTimestamp(a.dayOfStay, idx);

    const enc = await db
          .insert(s.encounter)
          .values({
            patientId: pid(a.patient),
            type: "ipd",
            department: a.department,
            consultantId: doctor.id,
            startedAt: admittedAt,
            endedAt: null,
            status: "admitted",
          })
          .returning().then(one);

    await db.insert(s.encounterPayer)
            .values({ encounterId: enc.id, payerId: payerOf(a.payer).id, policyNo: a.policyNo });

    const adm = await db
          .insert(s.admission)
          .values({
            encounterId: enc.id,
            admittedAt,
            dischargedAt: null,
            admissionType: a.admissionType,
            attendantName: a.attendantName,
            attendantPhone: a.attendantPhone,
            dischargeType: null,
            advanceAmount: a.advance,
          })
          .returning().then(one);

    await db.insert(s.bedOccupancy)
            .values({ admissionId: adm.id, bedId: bed.id, fromTs: admittedAt, toTs: null });

    await db.update(s.bed).set({ status: "occupied" }).where(eq(s.bed.id, bed.id));

    // Signed admission note.
    await db.insert(s.clinicalNote)
            .values({
              encounterId: enc.id,
              templateKey: SEED_TEMPLATE[a.department],
              payload: notePayload(a.department, a.note),
              authoredBy: signerFor(doctor.id),
              createdAt: clampPast(addMinutes(admittedAt, 45), now),
              signed: true,
            });

    // Vitals: one set on admission, one from this morning's round.
    const vitalRows: { at: Date; v: VitalsSeed }[] = [];
    const onAdmission = clampPast(addMinutes(admittedAt, 25), now);
    if (onAdmission.getTime() >= admittedAt.getTime()) vitalRows.push({ at: onAdmission, v: a.vitals });

    const roundAt = dayAt(now, 0, 7, 15);
    if (roundAt.getTime() > admittedAt.getTime() + 2 * HOUR && roundAt.getTime() <= now.getTime()) {
      vitalRows.push({
        at: roundAt,
        v: {
          bp: a.vitals.bp,
          pulse: Math.max(60, a.vitals.pulse - 6),
          temp: Math.max(98.2, Math.round((a.vitals.temp - 1.2) * 10) / 10),
          spo2: Math.min(99, a.vitals.spo2 + 1),
          weight: a.vitals.weight,
        },
      });
    }
    for (const row of vitalRows) {
      await db.insert(s.vitals)
                .values({
                  encounterId: enc.id,
                  bp: row.v.bp,
                  pulse: `${row.v.pulse}`,
                  temp: row.v.temp.toFixed(1),
                  spo2: `${row.v.spo2}`,
                  weight: `${row.v.weight}`,
                  recordedAt: row.at,
                  recordedBy: nurseId,
                });
    }

    // Lab orders and prescriptions raised on admission.
    for (const [i, test] of a.labs.entries()) {
      await db.insert(s.labOrder)
                .values({
                  encounterId: enc.id,
                  testName: test,
                  rate: rateOf(test),
                  orderedAt: clampPast(addMinutes(admittedAt, 60 + i * 5), now),
                });
    }

    for (const [i, drug] of a.drugs.entries()) {
      const r = rxOf(drug);
      await db.insert(s.prescription)
                .values({
                  encounterId: enc.id,
                  drugName: drug,
                  dose: r.dose,
                  frequency: r.frequency,
                  duration: r.duration,
                  quantity: r.quantity,
                  orderedAt: clampPast(addMinutes(admittedAt, 90 + i * 4), now),
                });
    }

    // Nursing notes: this morning, then last night, then yesterday evening.
    const noteSlots: { at: Date; shift: string }[] = [
      { at: dayAt(now, 0, 9, 30), shift: SHIFTS[0] },
      { at: dayAt(now, 1, 22, 15), shift: SHIFTS[2] },
      { at: dayAt(now, 1, 16, 40), shift: SHIFTS[1] },
    ];
    let written = 0;
    for (const [i, text] of a.nursing.entries()) {
      const slot = noteSlots[i % noteSlots.length];
      if (slot.at.getTime() < admittedAt.getTime() || slot.at.getTime() > now.getTime()) continue;
      await db.insert(s.nursingNote)
                .values({ admissionId: adm.id, note: text, shift: slot.shift, recordedAt: slot.at, recordedBy: nurseId });
      written += 1;
    }
    if (written === 0 && a.nursing.length > 0) {
      // Admitted within the last few hours — log the first note against admission.
      const at = clampPast(addMinutes(admittedAt, 70), now);
      if (at.getTime() >= admittedAt.getTime()) {
        await db.insert(s.nursingNote)
                    .values({ admissionId: adm.id, note: a.nursing[0], shift: SHIFTS[0], recordedAt: at, recordedBy: nurseId });
      }
    }
  }

  /* ── Today's OPD queue ─────────────────────────────────────────────────── */
  const arrivals = opdArrivalTimes(now, OPD_QUEUE.length);

  for (const [i, q] of OPD_QUEUE.entries()) {
    const doctor = doctorFor(q.department, q.doctorSlot);
    const startedAt = arrivals[i];

    const enc = await db
          .insert(s.encounter)
          .values({
            patientId: pid(q.patient),
            type: "opd",
            department: q.department,
            consultantId: doctor.id,
            startedAt,
            endedAt: null,
            status: q.status,
          })
          .returning().then(one);

    await db.insert(s.encounterPayer)
            .values({ encounterId: enc.id, payerId: payerOf(q.payer).id, policyNo: q.policyNo });

    if (q.vitals) {
      await db.insert(s.vitals)
                .values({
                  encounterId: enc.id,
                  bp: q.vitals.bp,
                  pulse: `${q.vitals.pulse}`,
                  temp: q.vitals.temp.toFixed(1),
                  spo2: `${q.vitals.spo2}`,
                  weight: `${q.vitals.weight}`,
                  recordedAt: clampPast(addMinutes(startedAt, 8), now),
                  recordedBy: nurseId,
                });
    }

    if (q.note) {
      await db.insert(s.clinicalNote)
                .values({
                  encounterId: enc.id,
                  templateKey: SEED_TEMPLATE[q.department],
                  payload: notePayload(q.department, q.note),
                  authoredBy: signerFor(doctor.id),
                  createdAt: clampPast(addMinutes(startedAt, 25), now),
                  signed: true,
                });
    }

    for (const [k, test] of (q.labs ?? []).entries()) {
      await db.insert(s.labOrder)
                .values({
                  encounterId: enc.id,
                  testName: test,
                  rate: rateOf(test),
                  orderedAt: clampPast(addMinutes(startedAt, 30 + k * 3), now),
                });
    }

    for (const [k, drug] of (q.drugs ?? []).entries()) {
      const r = rxOf(drug);
      await db.insert(s.prescription)
                .values({
                  encounterId: enc.id,
                  drugName: drug,
                  dose: r.dose,
                  frequency: r.frequency,
                  duration: r.duration,
                  quantity: r.quantity,
                  orderedAt: clampPast(addMinutes(startedAt, 35 + k * 3), now),
                });
    }
  }

  /* ── 3 discharged, fully billed encounters ─────────────────────────────── */
  for (const d of DISCHARGES) {
    const doctor = doctorFor(d.department, d.doctorSlot);
    const bed = bedOf(d.bed);
    const ward = wardOf(d.ward);
    const payer = payerOf(d.payer);

    // Discharge at 11:40, admission `days` days earlier at 18:40, so
    // bedDays(admittedAt, dischargedAt) is exactly `days`.
    const dischargedAt = dayAt(now, d.dischargedDaysAgo, 11, 40);
    const admittedAt = addHours(dischargedAt, -(d.days * 24 - 7));

    const enc = await db
          .insert(s.encounter)
          .values({
            patientId: pid(d.patient),
            type: "ipd",
            department: d.department,
            consultantId: doctor.id,
            startedAt: admittedAt,
            endedAt: dischargedAt,
            status: "billed",
          })
          .returning().then(one);

    await db.insert(s.encounterPayer)
            .values({ encounterId: enc.id, payerId: payer.id, policyNo: d.policyNo });

    const adm = await db
          .insert(s.admission)
          .values({
            encounterId: enc.id,
            admittedAt,
            dischargedAt,
            admissionType: d.admissionType,
            attendantName: d.attendantName,
            attendantPhone: d.attendantPhone,
            dischargeType: d.dischargeType,
            advanceAmount: d.advance,
          })
          .returning().then(one);

    // Closed occupancy — the bed went back to the pool and stays vacant.
    await db.insert(s.bedOccupancy)
            .values({ admissionId: adm.id, bedId: bed.id, fromTs: admittedAt, toTs: dischargedAt });

    await db.insert(s.clinicalNote)
            .values({
              encounterId: enc.id,
              templateKey: SEED_TEMPLATE[d.department],
              payload: notePayload(d.department, d.note),
              authoredBy: signerFor(doctor.id),
              createdAt: addMinutes(admittedAt, 50),
              signed: true,
            });

    await db.insert(s.clinicalNote)
            .values({
              encounterId: enc.id,
              templateKey: "discharge-summary",
              payload: { ...d.summary },
              authoredBy: signerFor(doctor.id),
              createdAt: addMinutes(dischargedAt, -60),
              signed: true,
            });

    for (const [i, drug] of d.drugs.entries()) {
      const r = rxOf(drug);
      await db.insert(s.prescription)
                .values({
                  encounterId: enc.id,
                  drugName: drug,
                  dose: r.dose,
                  frequency: r.frequency,
                  duration: r.duration,
                  quantity: r.quantity,
                  orderedAt: addMinutes(admittedAt, 100 + i * 5),
                });
    }

    /* Billing. Shares are computed inline with the money helpers so the
     * printed bill always re-adds exactly: payerShare + patientShare = amount. */
    const billedAt = addHours(dischargedAt, 1);

    const addLine = async (
      category: string,
      description: string,
      qty: number,
      rate: number
    ): Promise<number> => {
      const amount = qty * rate;
      const { payerShare, patientShare } = splitShare(amount, payer.copayPercent);
      const line = await db
              .insert(s.billLine)
              .values({
                encounterId: enc.id,
                category,
                description,
                qty,
                rate,
                amount,
                payerShare,
                patientShare,
                createdAt: billedAt,
              })
              .returning().then(one);
      return line.id;
    };

    // Consultation — one line, billed per day of stay.
    const consultName = `${d.department} Consultation`;
    const consultLineId = await addLine("Consultation", `${consultName} (${doctor.name})`, d.days, rateOf(consultName));
    await db.insert(s.billPosting)
            .values({
              encounterId: enc.id,
              sourceKind: "consultation",
              sourceId: String(enc.id),
              billLineId: consultLineId,
            });

    // Room rent — per-day split so a payer's room-rate cap shows as a
    // patient-borne differential (Private bed on a TPA that covers Semi-Private).
    const perDay = splitRoomRent(ward.dailyRate, payer.copayPercent, payer.coveredRoomRate);
    const roomLine = await db
          .insert(s.billLine)
          .values({
            encounterId: enc.id,
            category: "Room Rent",
            description: `${ward.name} · Bed ${bed.bedNumber}`,
            qty: d.days,
            rate: ward.dailyRate,
            amount: ward.dailyRate * d.days,
            payerShare: perDay.payerShare * d.days,
            patientShare: perDay.patientShare * d.days,
            createdAt: billedAt,
          })
          .returning().then(one);

    const occupancy = (await db
          .select()
          .from(s.bedOccupancy)
          .where(eq(s.bedOccupancy.admissionId, adm.id)))[0];

    // Day indexes are 0-based, exactly as getUnbilledItems numbers them
    // (`<occupancy>:<i>` for i = 0 … days - 1). Numbering from 1 left "Day 1"
    // looking unposted on every seeded bill.
    for (let day = 0; day < d.days; day += 1) {
      await db.insert(s.billPosting)
                .values({
                  encounterId: enc.id,
                  sourceKind: "bed_day",
                  sourceId: `${occupancy.id}:${day}`,
                  billLineId: roomLine.id,
                });
    }

    // Laboratory — one order, one line, one posting each.
    for (const [i, test] of d.labs.entries()) {
      const order = await db
              .insert(s.labOrder)
              .values({
                encounterId: enc.id,
                testName: test,
                rate: rateOf(test),
                orderedAt: addMinutes(admittedAt, 60 + i * 90),
              })
              .returning().then(one);
      const lineId = await addLine("Laboratory", test, 1, order.rate);
      await db.insert(s.billPosting)
                .values({
                  encounterId: enc.id,
                  sourceKind: "lab",
                  sourceId: String(order.id),
                  billLineId: lineId,
                });
    }

    for (const p of d.procedures) await addLine("Procedure", p.name, p.qty, rateOf(p.name));
    for (const p of d.pharmacy) await addLine("Pharmacy", p.name, p.qty, rateOf(p.name));
    for (const n of d.nursing) await addLine("Nursing", n.name, n.qty, rateOf(n.name));
    for (const o of d.other) await addLine("Other", o.name, o.qty, rateOf(o.name));
  }

  /* ── Everything past registration-through-billing: scheduling, casualty,
       laboratory, radiology, pharmacy, insurance, medical records ────────── */
  const { seedHmisModules } = await import("./hmis-modules");
  await seedHmisModules(db, now);
}
