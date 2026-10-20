/**
 * Additive test data: one fixed batch of realistic, fictional records added on
 * top of whatever a database already holds (see README, "Test data").
 *
 * Writes rows the way the app's own server actions write them (registration with
 * consent, OPD visit + payer, vitals recorded by the nurse login, signed
 * consultation note in the specialty's template, prescriptions (a drug that is
 * exactly one item of the target's drug master is written as the pad writes a
 * pick-list choice: its drug_id and the item's label; any other is written by
 * name with no drug-master item, as the pad writes a drug not stocked here, and
 * the pharmacy chooses its stock item at the counter), lab orders with sample/results/
 * validation via the app's analyte rules, imaging as radiology orders with
 * reports, follow-ups, appointments). Never deletes or updates existing rows,
 * never creates logins, specialties, services, payers, beds, bills or audit rows.
 *
 * One transaction, all or nothing. Refuses to run twice (batch marker: patient
 * phones 70000xxxxx, consultant reg. nos SMC/7xxxx), refuses a connection that
 * is not the named target, and refuses a rolled-back run against the real
 * schema (that would burn id sequence numbers). Writes the inserted ids per
 * table to backups/testdata-<schema>-<time>.json.
 *
 *   npm run db:testdata          dev (.env.local)
 *   npm run db:testdata:prod     production (.env.prod.local, --target=prod); back up first
 *   npm run db:testdata:check    read-only consistency check of the batch (…:prod for production)
 *
 * It prints which database it acts on first (project reference and port
 * only), and a production run refuses when a DATABASE_URL in the shell would
 * win over .env.prod.local (./database-target.mjs).
 */
process.env.TZ = "Asia/Kolkata";
import fs from "node:fs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { failureMessage } from "@/lib/db/errors";
import * as s from "@/lib/db/schema";
import { formatUhid } from "@/lib/numbering";
import { REGISTRATION_CONSENT } from "@/lib/consent";
import { SLOT_TIMES, CANCEL_REASONS } from "@/lib/constants";
import { getTemplate, templateSections } from "@/lib/templates";
import { templateFor, refText, deriveFlag, rangeFor, sampleNo, isImaging, type Analyte } from "@/app/(app)/lab/_lib/analytes";
import { inferModality, defaultTechnique } from "@/app/(app)/radiology/_lib/studies";
import { drugLabel, exactStockMatch } from "@/lib/drug-identity";
import { prescriptionLineError } from "@/lib/prescribing";
import { checkDatabaseTarget } from "./database-target.mjs";

const COMMIT = process.argv.includes("--commit");
// Dev by default. Production only when named explicitly (owner request, 14 Oct 2026).
const TARGET = process.argv.includes("--target=prod") ? "prod" : "dev";
const DEV_REF_SUFFIX = TARGET === "prod" ? "vesw" : "bczt"; // rf-health (prod) / rf-health-dev
const MARK_PHONE = "70000";

/* ── deterministic helpers ─────────────────────────────────────────────── */
let seed = 20261014;
const rnd = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const NOW = new Date();
const addMin = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);
const dayAt = (daysFromToday: number, hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + daysFromToday, h, m, 0, 0);
  return d;
};
const idList = (ids: number[] | undefined) => sql.join((ids && ids.length ? ids : [-1]).map((x) => sql`${x}`), sql`, `);
const localMidnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const fmtDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

/* ── the data ──────────────────────────────────────────────────────────── */
type Spec = "General Medicine" | "Orthopaedics" | "Obstetrics & Gynaecology" | "Paediatrics";
const NEW_CONSULTANTS: { name: string; qualification: string; regNo: string; department: Spec }[] = [
  { name: "Dr. Harish Chandra Gupta", qualification: "MBBS, MD (General Medicine)", regNo: "SMC/71204", department: "General Medicine" },
  { name: "Dr. Naveen Kumar Bandi", qualification: "MBBS, MS (Orthopaedics)", regNo: "SMC/72318", department: "Orthopaedics" },
  { name: "Dr. Kavya Sri Mandava", qualification: "MBBS, MS (Obstetrics & Gynaecology)", regNo: "SMC/73427", department: "Obstetrics & Gynaecology" },
  { name: "Dr. Farhan Ali Siddiqui", qualification: "MBBS, MD (Paediatrics)", regNo: "SMC/74536", department: "Paediatrics" },
];

type P = { name: string; age: number; sex: "M" | "F"; blood: string; allergies?: string; spec: Spec };
const PATIENTS: P[] = [
  // Paediatrics
  { name: "Aarav Kumar Nallapu", age: 4, sex: "M", blood: "B+", spec: "Paediatrics" },
  { name: "Ananya Reddy Gade", age: 7, sex: "F", blood: "O+", spec: "Paediatrics" },
  { name: "Mohammed Ayaan Qureshi", age: 2, sex: "M", blood: "A+", spec: "Paediatrics" },
  { name: "Saanvi Priya Kotha", age: 9, sex: "F", blood: "AB+", spec: "Paediatrics" },
  { name: "Vihaan Teja Bollineni", age: 11, sex: "M", blood: "O+", spec: "Paediatrics" },
  { name: "Ishita Varma Pinnamaneni", age: 5, sex: "F", blood: "B-", spec: "Paediatrics" },
  { name: "Rehan Joseph Matthews", age: 1, sex: "M", blood: "O-", spec: "Paediatrics" },
  { name: "Harshitha Lakshmi Ponnala", age: 12, sex: "F", blood: "A-", spec: "Paediatrics" },
  // Obstetrics & Gynaecology
  { name: "Swathi Chowdary Ravuri", age: 26, sex: "F", blood: "O+", spec: "Obstetrics & Gynaecology" },
  { name: "Fatima Begum Shaikh", age: 29, sex: "F", blood: "B+", spec: "Obstetrics & Gynaecology" },
  { name: "Deepika Rani Chilukuri", age: 31, sex: "F", blood: "A+", spec: "Obstetrics & Gynaecology" },
  { name: "Mounika Sai Vemula", age: 24, sex: "F", blood: "O+", spec: "Obstetrics & Gynaecology" },
  { name: "Sneha Kulkarni Deshpande", age: 34, sex: "F", blood: "AB+", spec: "Obstetrics & Gynaecology" },
  { name: "Rachel Suhasini Daniel", age: 28, sex: "F", blood: "B+", spec: "Obstetrics & Gynaecology" },
  { name: "Pavani Lakshmi Tadikonda", age: 22, sex: "F", blood: "A+", spec: "Obstetrics & Gynaecology" },
  { name: "Nazia Parveen Ansari", age: 37, sex: "F", blood: "O-", spec: "Obstetrics & Gynaecology" },
  // Orthopaedics
  { name: "Venkatesh Babu Gorantla", age: 46, sex: "M", blood: "B+", spec: "Orthopaedics" },
  { name: "Suresh Kumar Thota", age: 58, sex: "M", blood: "O+", spec: "Orthopaedics" },
  { name: "Lalitha Devi Mamidi", age: 63, sex: "F", blood: "A+", spec: "Orthopaedics" },
  { name: "Arjun Rao Kodali", age: 27, sex: "M", blood: "O+", spec: "Orthopaedics" },
  { name: "Imran Khan Pathan", age: 34, sex: "M", blood: "B+", allergies: "Ibuprofen", spec: "Orthopaedics" },
  { name: "Saraswati Bai Jadhav", age: 69, sex: "F", blood: "B-", spec: "Orthopaedics" },
  { name: "Kiran Prasad Yerra", age: 41, sex: "M", blood: "A-", spec: "Orthopaedics" },
  { name: "Nikhil Varma Datla", age: 19, sex: "M", blood: "O+", spec: "Orthopaedics" },
  { name: "Shobha Rani Nalla", age: 52, sex: "F", blood: "AB-", spec: "Orthopaedics" },
  { name: "Prakash Reddy Avula", age: 38, sex: "M", blood: "B+", spec: "Orthopaedics" },
  // General Medicine
  { name: "Ramakrishna Rao Pothula", age: 61, sex: "M", blood: "O+", spec: "General Medicine" },
  { name: "Jayalakshmi Kandula", age: 57, sex: "F", blood: "B+", spec: "General Medicine" },
  { name: "Syed Mustafa Hussaini", age: 49, sex: "M", blood: "A+", spec: "General Medicine" },
  { name: "Bhaskar Naidu Pemmasani", age: 66, sex: "M", blood: "B+", allergies: "Penicillin", spec: "General Medicine" },
  { name: "Usha Rani Kakarla", age: 44, sex: "F", blood: "O+", spec: "General Medicine" },
  { name: "Thomas Abraham Kurian", age: 72, sex: "M", blood: "A+", spec: "General Medicine" },
  { name: "Padmavathi Gunturu", age: 53, sex: "F", blood: "AB+", allergies: "Sulpha drugs", spec: "General Medicine" },
  { name: "Sunil Kumar Patnaik", age: 36, sex: "M", blood: "O-", spec: "General Medicine" },
  { name: "Anjali Mehta Joshi", age: 29, sex: "F", blood: "B+", spec: "General Medicine" },
  { name: "Gopal Krishna Vasireddy", age: 75, sex: "M", blood: "A-", spec: "General Medicine" },
  { name: "Rukhsana Begum Syed", age: 47, sex: "F", blood: "O+", spec: "General Medicine" },
  { name: "Mahesh Chandra Bhat", age: 55, sex: "M", blood: "B+", spec: "General Medicine" },
  { name: "Kalyani Durga Mutyala", age: 39, sex: "F", blood: "A+", spec: "General Medicine" },
  { name: "Victor Emmanuel Samuel", age: 64, sex: "M", blood: "O+", spec: "General Medicine" },
];
const LOCALITIES = ["Kothrud", "Aundh", "Baner", "Hadapsar", "Viman Nagar", "Wakad", "Kharadi", "Shivajinagar", "Karve Nagar", "Pimple Saudagar", "Magarpatta", "Erandwane"];
const address = (i: number) => {
  const loc = LOCALITIES[i % LOCALITIES.length];
  return [
    `Flat ${(i % 9) + 1}${"ABCD"[i % 4]}, Sai Residency, ${loc}, Pune`,
    `House No. ${120 + i * 7}, ${loc}, Pune`,
    `Plot ${10 + i}, Third Cross, ${loc}, Pune`,
    `${4 + i}, Shanti Nagar Society, ${loc}, Pune`,
  ][i % 4];
};

/** A clinical case: note fields (validated against the template), vitals, orders. */
type Case = {
  fields: (p: P, visit: Date) => Record<string, string>;
  vitals: (p: P) => { bp: string | null; pulse: string; temp: string; spo2: string; weight: string };
  rx: { drug: string; dose: string; freq: string; dur: string; qty: number }[];
  labs: string[];
  /** analyte -> value overrides for abnormal results */
  abnormal?: Record<string, string>;
  imaging?: { study: string; history: string; findings: string; impression: string };
  followUp?: string;
};
const adultVitals = (bp = "126/82", temp = "98.4", pulse = "82") => (p: P) => ({ bp, pulse, temp, spo2: "98", weight: String(p.sex === "M" ? 68 + (p.age % 9) : 58 + (p.age % 8)) });
const childWeight = (age: number) => [9.5, 9.5, 12, 14, 16, 18, 20, 22, 25, 27, 30, 33, 38][Math.min(age, 12)];
const childHeight = (age: number) => [75, 75, 87, 95, 102, 109, 115, 121, 127, 132, 138, 143, 149][Math.min(age, 12)];
const childVitals = (temp = "98.6", pulse = "104") => (p: P) => ({ bp: null, pulse, temp, spo2: "98", weight: String(childWeight(p.age)) });
const GM_EXAM = { general_condition: "Stable", pallor: "Absent", icterus: "Absent", cyanosis: "Absent", oedema: "Absent", cvs: "S1 S2 heard, no murmurs", rs: "Bilateral air entry equal, no added sounds", pa: "Soft, non-tender, no organomegaly", cns: "Conscious, oriented, no focal deficit" };

const CASES: Record<Spec, Case[]> = {
  "General Medicine": [
    { fields: () => ({ chief_complaint: "Fever with body aches and headache for 3 days.", duration: "3 days", onset: "Sudden", progression: "Static", hopi: "High-grade fever with chills, generalised body pain and headache. No bleeding, no rash, no breathlessness.", past_history: "No known chronic illness.", personal_history: "Non-smoker. Mixed diet.", ...GM_EXAM, general_condition: "Fair", provisional_diagnosis: "Acute febrile illness, viral fever likely. Rule out dengue.", plan: "Antipyretics and oral fluids. CBP and dengue NS1 today. Review with reports." }),
      vitals: adultVitals("118/76", "101.2", "98"), rx: [{ drug: "Tab. Paracetamol 650 mg (strip of 15)", dose: "1 tab", freq: "1-1-1", dur: "5 days", qty: 15 }, { drug: "ORS Sachet (WHO Formula)", dose: "1 sachet", freq: "SOS", dur: "3 days", qty: 6 }],
      labs: ["Complete Blood Picture (CBP)", "Dengue NS1 Antigen"], abnormal: { "Platelet Count": "128000" }, followUp: "Review in 3 days with CBP report; come earlier if bleeding or persistent vomiting." },
    { fields: () => ({ chief_complaint: "Increased thirst and frequent urination for 2 months.", duration: "2 months", onset: "Gradual", progression: "Worsening", hopi: "Polyuria, polydipsia and fatigue. Known diabetic for 4 years, irregular with medicines.", past_history: "Type 2 diabetes mellitus for 4 years.", personal_history: "Sedentary work. Non-smoker.", ...GM_EXAM, provisional_diagnosis: "Type 2 diabetes mellitus, poorly controlled.", plan: "Metformin restarted. Diet counselling. HbA1c and RBS. Review in 2 weeks." }),
      vitals: adultVitals("134/86"), rx: [{ drug: "Tab. Metformin 500 mg (strip of 15)", dose: "1 tab", freq: "1-0-1", dur: "1 month", qty: 60 }],
      labs: ["Random Blood Sugar (RBS)", "HbA1c (Glycated Haemoglobin)"], abnormal: { "Blood Glucose, Random": "236", "Glycated Haemoglobin (HbA1c)": "8.4", "Estimated Average Glucose": "194" }, followUp: "Diabetes review with fasting sugar in 2 weeks." },
    { fields: () => ({ chief_complaint: "Headache and giddiness for 1 week.", duration: "1 week", onset: "Gradual", progression: "Static", hopi: "Occipital headache, worse in the mornings. No vomiting, no visual disturbance, no weakness.", past_history: "Not a known hypertensive.", personal_history: "Smoker, 5 cigarettes a day. Advised to stop.", ...GM_EXAM, provisional_diagnosis: "Essential hypertension, newly detected.", plan: "Amlodipine started. Salt restriction. RFT, lipid profile and ECG. BP review in 2 weeks." }),
      vitals: adultVitals("158/98", "98.4", "86"), rx: [{ drug: "Tab. Amlodipine 5 mg (strip of 15)", dose: "1 tab", freq: "1-0-0", dur: "1 month", qty: 30 }],
      labs: ["Renal Function Test (RFT)", "Lipid Profile"], abnormal: { "Total Cholesterol": "236", "LDL Cholesterol": "152" },
      imaging: { study: "Electrocardiogram (ECG)", history: "Newly detected hypertension, baseline ECG.", findings: "Sinus rhythm, rate 86 per minute. Normal axis. No ST-T changes. No left ventricular hypertrophy by voltage criteria.", impression: "Normal ECG." }, followUp: "BP review in 2 weeks with home BP readings." },
    { fields: () => ({ chief_complaint: "Burning pain in the upper abdomen after meals for 2 weeks.", duration: "2 weeks", onset: "Gradual", progression: "Static", hopi: "Epigastric burning, worse after spicy food and at night. No vomiting of blood, no black stools.", past_history: "Nil significant.", personal_history: "Irregular meal timings.", ...GM_EXAM, pa: "Mild epigastric tenderness, no guarding", provisional_diagnosis: "Acid peptic disease.", plan: "Pantoprazole for 2 weeks. Small frequent meals, avoid spicy food." }),
      vitals: adultVitals("122/80"), rx: [{ drug: "Tab. Pantoprazole 40 mg (strip of 10)", dose: "1 tab", freq: "1-0-0", dur: "15 days", qty: 15 }], labs: [] },
    { fields: () => ({ chief_complaint: "Cough with fever for 5 days.", duration: "5 days", onset: "Gradual", progression: "Worsening", hopi: "Productive cough with yellowish sputum, fever and mild breathlessness on exertion.", past_history: "No asthma or tuberculosis.", personal_history: "Non-smoker.", ...GM_EXAM, general_condition: "Fair", rs: "Crepitations in the right lower zone", provisional_diagnosis: "Lower respiratory tract infection, right lower lobe.", plan: "Oral antibiotics and antipyretics. CBP, CRP and chest X-ray." }),
      vitals: adultVitals("120/78", "100.4", "96"), rx: [{ drug: "Tab. Amoxicillin + Clavulanate 625 mg (strip of 10)", dose: "1 tab", freq: "1-0-1", dur: "5 days", qty: 10 }, { drug: "Tab. Paracetamol 650 mg (strip of 15)", dose: "1 tab", freq: "SOS", dur: "5 days", qty: 10 }],
      labs: ["Complete Blood Picture (CBP)", "C-Reactive Protein (CRP)"], abnormal: { "Total Leucocyte Count": "13800", "C-Reactive Protein": "38" },
      imaging: { study: "X-Ray Chest PA View", history: "Cough and fever for 5 days, crepitations right lower zone.", findings: "Patchy air-space opacity in the right lower zone. Cardiac silhouette is normal. Costophrenic angles are clear.", impression: "Right lower zone consolidation, suggestive of pneumonia." } },
    { fields: () => ({ chief_complaint: "Tiredness and weight gain for 3 months.", duration: "3 months", onset: "Insidious", progression: "Worsening", hopi: "Fatigue, cold intolerance, constipation and weight gain of about 4 kg.", past_history: "Nil significant.", personal_history: "Vegetarian diet.", ...GM_EXAM, provisional_diagnosis: "Hypothyroidism, suspected.", plan: "Thyroid profile. Review with report." }),
      vitals: adultVitals("124/82", "98.2", "64"), rx: [], labs: ["Thyroid Profile (T3, T4, TSH)"], abnormal: { "Thyroid Stimulating Hormone (TSH)": "9.8" }, followUp: "Review with thyroid profile to start treatment." },
  ],
  Orthopaedics: [
    { fields: () => ({ chief_complaint: "Pain in the right knee for 6 months, worse on climbing stairs.", duration: "6 months", mechanism: "Insidious onset, no history of trauma", pain_score: "6", hopi: "Gradually increasing pain, morning stiffness for about 10 minutes, occasional swelling after walking.", affected_region: "Knee", side: "Right", weight_bearing: "Full weight bearing", past_history: "Nil significant.", inspection: "No visible deformity, mild swelling", swelling: "Mild", deformity: "Absent", tenderness: "Medial joint line tenderness", crepitus: "Present", abnormal_mobility: "Absent", rom: "Flexion 0 to 110 degrees, painful terminal flexion", distal_nvs: "Intact", provisional_diagnosis: "Osteoarthritis of the right knee.", line_of_management: "Physiotherapy and activity modification", immobilisation: "Not required", plan: "Analgesics, calcium, quadriceps strengthening exercises. X-ray right knee." }),
      vitals: adultVitals("132/84"), rx: [{ drug: "Tab. Paracetamol 650 mg (strip of 15)", dose: "1 tab", freq: "1-0-1", dur: "10 days", qty: 20 }, { drug: "Tab. Calcium + Vitamin D3 (strip of 15)", dose: "1 tab", freq: "0-1-0", dur: "1 month", qty: 30 }], labs: [],
      imaging: { study: "X-Ray Limb / Joint (AP & Lateral)", history: "Right knee pain for 6 months, crepitus. Rule out osteoarthritis.", findings: "Reduced medial tibiofemoral joint space with marginal osteophytes. Subchondral sclerosis. No fracture.", impression: "Osteoarthritic changes, right knee." }, followUp: "Review after 4 weeks of physiotherapy." },
    { fields: () => ({ chief_complaint: "Pain and swelling of the left ankle after a twist while playing football.", duration: "2 days", mechanism: "Sports injury", pain_score: "7", hopi: "Inversion injury while playing. Able to walk with pain.", affected_region: "Ankle", side: "Left", weight_bearing: "Partial weight bearing", past_history: "Nil.", inspection: "Swelling over the lateral malleolus", swelling: "Moderate", deformity: "Absent", tenderness: "Anterior talofibular ligament", crepitus: "Absent", abnormal_mobility: "Absent", rom: "Painful inversion, restricted", distal_nvs: "Intact", provisional_diagnosis: "Lateral ligament sprain of the left ankle, grade II.", line_of_management: "Conservative, immobilisation and analgesia", immobilisation: "Walker boot / ankle brace", plan: "Rest, ice, compression, elevation. Ankle brace. X-ray to rule out fracture." }),
      vitals: adultVitals("120/78"), rx: [{ drug: "Tab. Paracetamol 650 mg (strip of 15)", dose: "1 tab", freq: "1-1-1", dur: "5 days", qty: 15 }], labs: [],
      imaging: { study: "X-Ray Limb / Joint (AP & Lateral)", history: "Inversion injury left ankle, rule out fracture.", findings: "No fracture or dislocation. Soft tissue swelling over the lateral malleolus.", impression: "No bony injury." } },
    { fields: () => ({ chief_complaint: "Low back pain for 3 weeks.", duration: "3 weeks", mechanism: "Insidious onset, no history of trauma", pain_score: "5", hopi: "Dull aching pain in the lower back, worse after long sitting. No radiation to the legs, no bladder or bowel complaints.", affected_region: "Dorsolumbar spine", side: "Midline / Not applicable", weight_bearing: "Full weight bearing", past_history: "Desk job.", inspection: "Normal spinal curvature", swelling: "Absent", deformity: "Absent", tenderness: "Paraspinal muscle tenderness L4-L5", crepitus: "Absent", abnormal_mobility: "Absent", rom: "Forward flexion mildly painful", distal_nvs: "Intact, SLR negative bilaterally", provisional_diagnosis: "Mechanical low back pain.", line_of_management: "Physiotherapy and activity modification", immobilisation: "Not required", plan: "Analgesics, posture correction and back exercises." }),
      vitals: adultVitals("128/80"), rx: [{ drug: "Tab. Paracetamol 650 mg (strip of 15)", dose: "1 tab", freq: "1-0-1", dur: "7 days", qty: 14 }], labs: [] },
    { fields: () => ({ chief_complaint: "Pain and swelling of the right wrist after a fall at home.", duration: "1 day", mechanism: "Slip and fall at home", pain_score: "8", hopi: "Fell on an outstretched hand. Unable to move the wrist since.", affected_region: "Wrist", side: "Right", weight_bearing: "Not applicable, upper limb", past_history: "Nil.", inspection: "Dinner-fork deformity of the right wrist", swelling: "Moderate", deformity: "Present", tenderness: "Distal radius", crepitus: "Present", abnormal_mobility: "Present", rom: "Painful, restricted", distal_nvs: "Intact", provisional_diagnosis: "Distal radius fracture, right, suspected.", line_of_management: "Closed reduction and immobilisation", immobilisation: "POP slab, below elbow", plan: "Below-elbow slab, analgesics, limb elevation. X-ray wrist." }),
      vitals: adultVitals("136/86", "98.4", "92"), rx: [{ drug: "Tab. Paracetamol 650 mg (strip of 15)", dose: "1 tab", freq: "1-1-1", dur: "5 days", qty: 15 }, { drug: "Tab. Calcium + Vitamin D3 (strip of 15)", dose: "1 tab", freq: "0-1-0", dur: "1 month", qty: 30 }], labs: [],
      imaging: { study: "X-Ray Limb / Joint (AP & Lateral)", history: "Fall on outstretched hand, deformity right wrist.", findings: "Transverse fracture of the distal radius with dorsal angulation. Ulnar styloid intact.", impression: "Distal radius fracture, right (Colles type)." }, followUp: "Check X-ray and slab review in 1 week." },
    { fields: () => ({ chief_complaint: "Pain and stiffness of the left shoulder for 2 months.", duration: "2 months", mechanism: "Insidious onset, no history of trauma", pain_score: "6", hopi: "Difficulty combing hair and reaching behind the back. Night pain.", affected_region: "Shoulder", side: "Left", weight_bearing: "Not applicable, upper limb", past_history: "Type 2 diabetes for 6 years.", inspection: "No wasting", swelling: "Absent", deformity: "Absent", tenderness: "Diffuse", crepitus: "Absent", abnormal_mobility: "Absent", rom: "Global restriction, external rotation most affected", distal_nvs: "Intact", provisional_diagnosis: "Adhesive capsulitis of the left shoulder.", line_of_management: "Physiotherapy and activity modification", immobilisation: "Not required", plan: "Analgesics and supervised physiotherapy." }),
      vitals: adultVitals("130/84"), rx: [{ drug: "Tab. Paracetamol 650 mg (strip of 15)", dose: "1 tab", freq: "1-0-1", dur: "10 days", qty: 20 }], labs: ["Random Blood Sugar (RBS)"] },
  ],
  "Obstetrics & Gynaecology": [
    { fields: (_p, v) => { const lmp = new Date(v.getTime() - 196 * 86_400_000); const edd = new Date(lmp.getTime() + 280 * 86_400_000);
        return { chief_complaint: "Routine antenatal check-up.", duration: "28 weeks of amenorrhoea", visit_type: "Antenatal, routine check", obstetric_formula: "G2 P1 L1", lmp: fmtDate(lmp), edd: fmtDate(edd), gestational_age: "28 weeks", booking_status: "Booked, this hospital", obstetric_history: "First pregnancy normal vaginal delivery, 3 years ago, uneventful.", menstrual_history: "Regular cycles of 28-30 days before pregnancy.", past_history: "Nil significant.", general_condition: "Stable", pallor: "Absent", pedal_oedema: "Absent", cvs_rs: "Normal", fundal_height: "28 cm", presentation: "Cephalic", fhr: "142 bpm, regular", pa_findings: "Uterus corresponds to 28 weeks, relaxed", provisional_diagnosis: "Intrauterine pregnancy of 28 weeks, progressing normally.", plan: "Continue iron and calcium. Growth scan. Review in 4 weeks." }; },
      vitals: adultVitals("112/72", "98.4", "88"), rx: [{ drug: "Tab. Iron + Folic Acid (strip of 10)", dose: "1 tab", freq: "0-1-0", dur: "1 month", qty: 30 }, { drug: "Tab. Calcium + Vitamin D3 (strip of 15)", dose: "1 tab", freq: "0-0-1", dur: "1 month", qty: 30 }],
      labs: ["Complete Blood Picture (CBP)", "Urine Routine & Microscopy"],
      imaging: { study: "Ultrasound Abdomen & Pelvis", history: "28 weeks pregnancy, growth scan.", findings: "Single live intrauterine fetus in cephalic presentation. Fetal heart activity present. Liquor adequate. Placenta posterior, grade I. Biometry corresponds to about 28 weeks.", impression: "Single live intrauterine pregnancy of about 28 weeks." }, followUp: "Antenatal visit at 32 weeks." },
    { fields: (_p, v) => { const lmp = new Date(v.getTime() - 140 * 86_400_000); const edd = new Date(lmp.getTime() + 280 * 86_400_000);
        return { chief_complaint: "Tiredness during pregnancy.", duration: "20 weeks of amenorrhoea", visit_type: "Antenatal, with complaints", obstetric_formula: "G1 P0", lmp: fmtDate(lmp), edd: fmtDate(edd), gestational_age: "20 weeks", booking_status: "Booked, this hospital", menstrual_history: "Regular cycles before pregnancy.", past_history: "Nil.", general_condition: "Stable", pallor: "Present", pedal_oedema: "Absent", cvs_rs: "Normal", fundal_height: "At the umbilicus", presentation: "Not applicable", fhr: "148 bpm, regular", provisional_diagnosis: "Intrauterine pregnancy of 20 weeks with mild anaemia.", plan: "Iron supplementation, iron-rich diet. Repeat haemoglobin in 4 weeks." }; },
      vitals: adultVitals("108/70", "98.6", "94"), rx: [{ drug: "Tab. Iron + Folic Acid (strip of 10)", dose: "1 tab", freq: "1-0-1", dur: "1 month", qty: 60 }], labs: ["Complete Blood Picture (CBP)"], abnormal: { Haemoglobin: "9.6" }, followUp: "Repeat haemoglobin and antenatal review in 4 weeks." },
    { fields: () => ({ chief_complaint: "Irregular periods for 6 months.", duration: "6 months", visit_type: "Gynaecology, outpatient", menstrual_history: "Cycles of 35-50 days, flow 5 days, no clots.", past_history: "Nil.", general_condition: "Stable", pallor: "Absent", pedal_oedema: "Absent", cvs_rs: "Normal", presentation: "Not applicable", pa_findings: "Soft, no mass", provisional_diagnosis: "Oligomenorrhoea, polycystic ovarian syndrome suspected.", plan: "Thyroid profile and pelvic ultrasound. Lifestyle advice." }),
      vitals: adultVitals("118/76"), rx: [], labs: ["Thyroid Profile (T3, T4, TSH)"],
      imaging: { study: "Ultrasound Abdomen & Pelvis", history: "Irregular cycles for 6 months, rule out PCOS.", findings: "Uterus normal in size and echotexture. Both ovaries bulky with multiple peripheral follicles. No free fluid.", impression: "Polycystic ovarian morphology." }, followUp: "Review with thyroid and scan reports." },
    { fields: () => ({ chief_complaint: "Postnatal review.", duration: "6 weeks after delivery", visit_type: "Postnatal review", obstetric_formula: "G1 P1 L1", obstetric_history: "Normal vaginal delivery 6 weeks ago, baby well.", general_condition: "Stable", pallor: "Absent", pedal_oedema: "Absent", cvs_rs: "Normal", presentation: "Not applicable", pa_findings: "Uterus involuted", provisional_diagnosis: "Postnatal review after normal vaginal delivery, uneventful.", plan: "Continue iron and calcium for 3 months. Contraception counselling." }),
      vitals: adultVitals("114/74"), rx: [{ drug: "Tab. Iron + Folic Acid (strip of 10)", dose: "1 tab", freq: "0-1-0", dur: "1 month", qty: 30 }, { drug: "Tab. Calcium + Vitamin D3 (strip of 15)", dose: "1 tab", freq: "0-0-1", dur: "1 month", qty: 30 }], labs: [] },
    { fields: (_p, v) => { const lmp = new Date(v.getTime() - 112 * 86_400_000); const edd = new Date(lmp.getTime() + 280 * 86_400_000);
        return { chief_complaint: "Burning while passing urine for 3 days.", duration: "3 days", visit_type: "Antenatal, with complaints", obstetric_formula: "G2 P1 L1", lmp: fmtDate(lmp), edd: fmtDate(edd), gestational_age: "16 weeks", booking_status: "Booked, elsewhere", general_condition: "Stable", pallor: "Absent", pedal_oedema: "Absent", cvs_rs: "Normal", presentation: "Not applicable", fhr: "150 bpm, regular", provisional_diagnosis: "Urinary tract infection in pregnancy of 16 weeks.", plan: "Urine routine, oral antibiotics safe in pregnancy, plenty of fluids." }; },
      vitals: adultVitals("110/72", "99.2", "90"), rx: [{ drug: "Tab. Amoxicillin + Clavulanate 625 mg (strip of 10)", dose: "1 tab", freq: "1-0-1", dur: "5 days", qty: 10 }], labs: ["Urine Routine & Microscopy"], abnormal: { "Protein (Albumin)": "Trace" } },
  ],
  Paediatrics: [
    { fields: (p) => ({ chief_complaint: "Fever and cold for 2 days.", duration: "2 days", treatment_taken: "Syrup paracetamol at home", hopi: "Low-grade fever, running nose and mild cough. Feeding well.", immunisation: "Up to date as per NIS", development: "Age-appropriate", weight: String(childWeight(p.age)), height: String(childHeight(p.age)), nutritional_status: "Normal, above 80%", general_condition: "Active", hydration: "Well hydrated", pallor: "Absent", ent: "Congested throat, no exudate", rs: "Clear", cvs: "Normal", pa: "Soft", cns: "Normal", provisional_diagnosis: "Acute upper respiratory tract infection.", drug_dosing: "Paracetamol 15 mg/kg/dose", plan: "Paracetamol syrup, steam inhalation, plenty of fluids." }),
      vitals: childVitals("100.2", "118"), rx: [{ drug: "Syrup Paracetamol 125 mg/5 ml (60 ml)", dose: "5 ml", freq: "1-1-1", dur: "3 days", qty: 1 }], labs: [] },
    { fields: (p) => ({ chief_complaint: "Loose stools and vomiting since yesterday.", duration: "1 day", treatment_taken: "None", hopi: "Six watery stools and three episodes of vomiting. Passing urine less often.", immunisation: "Up to date as per NIS", development: "Age-appropriate", weight: String(childWeight(p.age)), nutritional_status: "Normal, above 80%", general_condition: "Irritable", hydration: "Some dehydration", pallor: "Absent", rs: "Clear", cvs: "Normal", pa: "Soft, hyperactive bowel sounds", cns: "Normal", provisional_diagnosis: "Acute gastroenteritis with some dehydration.", drug_dosing: "ORS 75 ml/kg over 4 hours", plan: "Oral rehydration, continue feeds, watch for danger signs." }),
      vitals: childVitals("99.0", "126"), rx: [{ drug: "ORS Sachet (WHO Formula)", dose: "1 sachet", freq: "SOS", dur: "3 days", qty: 10 }], labs: [] , followUp: "Review in 2 days, earlier if not drinking or passing less urine." },
    { fields: (p) => ({ chief_complaint: "Cough and breathing difficulty at night for 3 days.", duration: "3 days", treatment_taken: "Cough syrup", hopi: "Dry cough worse at night, noisy breathing. Similar episode last winter.", immunisation: "Up to date as per NIS", development: "Age-appropriate", weight: String(childWeight(p.age)), nutritional_status: "Normal, above 80%", general_condition: "Active", hydration: "Well hydrated", pallor: "Absent", rs: "Bilateral wheeze, no crepitations", cvs: "Normal", pa: "Soft", cns: "Normal", provisional_diagnosis: "Wheeze-associated lower respiratory infection.", drug_dosing: "Levosalbutamol nebulisation", plan: "Nebulisation, chest X-ray, review in 3 days." }),
      vitals: childVitals("99.4", "122"), rx: [{ drug: "Respule, Levosalbutamol 0.63 mg", dose: "1 vial", freq: "1-1-1", dur: "3 days", qty: 9 }], labs: [],
      imaging: { study: "X-Ray Chest PA View", history: "Recurrent wheeze, rule out consolidation.", findings: "Hyperinflated lung fields. No focal consolidation. Cardiac silhouette normal.", impression: "Hyperinflation, consistent with reactive airway disease. No consolidation." } },
    { fields: (p) => ({ chief_complaint: "Routine growth and immunisation review.", duration: "Not applicable", hopi: "No complaints. Eating and playing well.", birth_history: "Term normal delivery, birth weight 3.0 kg.", immunisation: "Up to date as per NIS", feeding_history: "Family diet", development: "Age-appropriate", weight: String(childWeight(p.age)), height: String(childHeight(p.age)), nutritional_status: "Normal, above 80%", general_condition: "Active and playful", hydration: "Well hydrated", pallor: "Absent", rs: "Clear", cvs: "Normal", pa: "Soft", cns: "Normal", provisional_diagnosis: "Healthy child, growth appropriate for age.", plan: "Continue immunisation schedule." }),
      vitals: childVitals("98.4", "100"), rx: [], labs: [] },
    { fields: (p) => ({ chief_complaint: "High fever for 3 days.", duration: "3 days", treatment_taken: "Syrup paracetamol", hopi: "High-grade fever with body pains and poor appetite. No bleeding, no rash.", immunisation: "Up to date as per NIS", development: "Age-appropriate", weight: String(childWeight(p.age)), nutritional_status: "Normal, above 80%", general_condition: "Lethargic", hydration: "Well hydrated", pallor: "Absent", rs: "Clear", cvs: "Normal", pa: "Soft, no hepatomegaly", cns: "Normal", provisional_diagnosis: "Acute febrile illness, rule out dengue.", drug_dosing: "Paracetamol 15 mg/kg/dose", plan: "CBP and dengue NS1, fluids, paracetamol. Review with reports." }),
      vitals: childVitals("102.0", "130"), rx: [{ drug: "Syrup Paracetamol 125 mg/5 ml (60 ml)", dose: "5 ml", freq: "1-1-1", dur: "3 days", qty: 1 }],
      labs: ["Complete Blood Picture (CBP)", "Dengue NS1 Antigen"], followUp: "Review tomorrow with the CBP report." },
  ],
};

/* ── generation plan (indexes into PATIENTS) ───────────────────────────── */
// 24 completed visits over the last 14 days, 12 visits in today's queue, 4 with appointments only.
const PAST = [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 16, 17, 18, 19, 20, 21, 26, 27, 28, 29, 30, 31];
const TODAY = [6, 7, 14, 15, 22, 23, 24, 32, 33, 34, 35, 36];
const APPT_ONLY = [25, 37, 38, 39];
const PAST_DAYS = [1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 7, 7, 8, 9, 9, 10, 11, 12, 12, 13, 13, 14, 14, 14];
const MORNING = ["09:10", "09:35", "10:05", "10:40", "11:15", "11:50", "12:20", "16:10", "16:45", "17:20"];

/* ── lab values from the app's own analyte definitions ─────────────────── */
function fmtNum(v: number, lo?: number, hi?: number): string {
  const span = Math.max(Math.abs(hi ?? 0), Math.abs(lo ?? 0), Math.abs(v));
  if (span >= 1000) return String(Math.round(v / 100) * 100);
  if (span >= 100) return String(Math.round(v));
  if (span >= 10) return v.toFixed(1).replace(/\.0$/, "");
  if (span >= 2) return v.toFixed(1);
  return v.toFixed(2);
}
function normalValue(a: Analyte, p: P, testName: string): string | null {
  if (a.kind === "text") return null;
  if (a.kind === "choice") {
    if (testName.startsWith("Blood Grouping")) {
      if (a.name.startsWith("ABO")) return p.blood.replace(/[+-]/, "");
      return p.blood.endsWith("+") ? "Positive" : "Negative";
    }
    return (a.normal && a.normal[0]) ?? a.options[0];
  }
  const r = rangeFor(a.range, p.sex);
  const lo = r.low, hi = r.high;
  let v: number;
  if (lo != null && hi != null) v = lo + (hi - lo) * (0.35 + rnd() * 0.3);
  else if (hi != null) v = hi * (0.7 + rnd() * 0.15);
  else if (lo != null) v = lo * (1.15 + rnd() * 0.2);
  else return null;
  if (/\/hpf|count/i.test(`${a.unit ?? ""} ${a.name}`) && (hi ?? 0) < 100) return String(Math.round(v));
  return fmtNum(v, lo, hi);
}

/* ── main ───────────────────────────────────────────────────────────────── */
async function main() {
  checkDatabaseTarget({ production: TARGET === "prod" });
  if (new Date().getTimezoneOffset() !== -330) throw new Error("timezone must be IST (TZ=Asia/Kolkata)");
  const url = new URL(process.env.DATABASE_URL ?? "postgres://x");
  const ref = url.username.split(".")[1] ?? "";
  if (!ref.endsWith(DEV_REF_SUFFIX)) throw new Error(`refusing: connection is not the ${TARGET} database (ref …${ref.slice(-4)})`);
  const schemaName = (await db.execute(sql`select current_schema() as s`)).rows[0].s as string;
  if (schemaName === "public" && !COMMIT) throw new Error("refusing a rolled-back run on public (it would burn id sequences); dry-run in a disposable schema instead");
  console.log(`target: ${TARGET} database (…${ref.slice(-4)}), schema ${schemaName}, ${COMMIT ? "COMMIT" : "ROLLBACK"}; now ${NOW.toString()}`);

  const manifest: Record<string, number[]> = {};
  const note = (t: string, id: number) => ((manifest[t] ??= []).push(id), id);

  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('rf-health-testdata'))`);

    // ── preflight ──
    const one = async (q: any) => (await tx.execute(q)).rows[0] as any;
    if ((await one(sql`select count(*)::int n from hospital_profile`)).n !== 1) throw new Error("hospital_profile must have exactly 1 row");
    if ((await one(sql`select count(*)::int n from patient where regexp_replace(phone,'\D','','g') like ${MARK_PHONE + "%"}`)).n > 0) throw new Error("this batch already exists (phones 70000xxxxx); refusing to add duplicates");
    if ((await one(sql`select count(*)::int n from consultant where reg_no like 'SMC/7%'`)).n > 0) throw new Error("consultants SMC/7xxxx already exist");
    const norm = (n: string) => n.trim().replace(/\s+/g, " ").toLowerCase();
    const existingNames = new Set((await tx.select({ name: s.patient.name }).from(s.patient)).map((r) => norm(r.name)));
    const clash = PATIENTS.filter((p) => existingNames.has(norm(p.name)));
    if (clash.length) throw new Error(`patient names already present: ${clash.map((p) => p.name).join(", ")}`);
    const consultantNames = new Set((await tx.select({ name: s.consultant.name }).from(s.consultant)).map((r) => norm(r.name)));
    if (NEW_CONSULTANTS.some((c) => consultantNames.has(norm(c.name)))) throw new Error("a new consultant name already exists");

    const specs = await tx.select().from(s.specialty);
    const specOf = (name: string) => {
      const sp = specs.find((x) => x.name === name);
      if (!sp || !sp.active) throw new Error(`specialty ${name} missing or inactive`);
      if (Array.isArray(sp.templateFields) && (sp.templateFields as any[]).some((f: any) => f.active !== false)) throw new Error(`${name} has administrator-defined fields; extend the generator before running`);
      return sp;
    };
    // The pad's drug list: a case drug that is exactly one stocked item is
    // prescribed as that item (addPrescription refuses such a drug as free text).
    const drugMaster = await tx.select().from(s.drug);
    const rxItem = (name: string) => exactStockMatch(name, drugMaster);
    const services = await tx.select().from(s.service);
    const svc = (name: string) => { const x = services.find((r) => r.name === name); if (!x) throw new Error(`service missing: ${name}`); return x; };
    const users = await tx.select().from(s.appUser);
    const userOf = (role: string) => { const u = users.find((x) => x.role === role && x.active); if (!u) throw new Error(`no active ${role} user`); return u; };
    const frontDesk = userOf("front_desk"), doctor = userOf("doctor"), lab = userOf("lab"), nurse = userOf("nurse");
    const payers = await tx.select().from(s.payer);
    const cash = payers.find((p) => p.type === "cash"), tpa = payers.filter((p) => p.type === "tpa");
    if (!cash || !tpa.length) throw new Error("payers missing");
    for (const sp of ["General Medicine", "Orthopaedics", "Obstetrics & Gynaecology", "Paediatrics"] as Spec[]) { specOf(sp); svc(`${sp} Consultation`); }

    // Validate every case's note against its template before writing anything.
    const validate = (spec: Spec, payload: Record<string, string>) => {
      const t = getTemplate(specOf(spec).templateKey);
      const fields = templateSections(t, "consult").flatMap((x) => x.fields);
      for (const [k, v] of Object.entries(payload)) {
        if (k.startsWith("_")) continue;
        const f = fields.find((x) => x.key === k);
        if (!f) throw new Error(`${spec}: field ${k} not in template ${t.key}`);
        if (f.type === "select" && !(f.options ?? []).includes(v)) throw new Error(`${spec}: ${k}="${v}" not an option`);
        if (f.type === "number" && Number.isNaN(Number(v))) throw new Error(`${spec}: ${k} not a number`);
      }
      for (const f of fields) if (f.required && !payload[f.key]) throw new Error(`${spec}: required ${f.key} missing`);
      return t.key;
    };
    for (const [spec, cases] of Object.entries(CASES) as [Spec, Case[]][]) for (const c of cases) {
      validate(spec, c.fields(PATIENTS[0], NOW));
      for (const d of c.rx) {
        svc(d.drug);
        // The values addPrescription accepts, in the chosen item's unit.
        const bad = prescriptionLineError({ dose: d.dose, frequency: d.freq, duration: d.dur, quantity: d.qty, form: rxItem(d.drug)?.form ?? null });
        if (bad) throw new Error(`${spec}: ${d.drug}: ${bad}`);
      }
      for (const l of c.labs) { if (isImaging(l)) throw new Error(`${l} is imaging`); svc(l); templateFor(l); }
      for (const k of Object.keys(c.abnormal ?? {})) if (!c.labs.some((l) => templateFor(l).analytes.some((a) => a.name === k))) throw new Error(`${spec}: abnormal value for unknown analyte ${k}`);
      if (c.imaging) { svc(c.imaging.study); if (!isImaging(c.imaging.study)) throw new Error(`${c.imaging.study} not imaging`); }
    }

    // ── consultants ──
    const consultantsBySpec: Record<string, { id: number; name: string }[]> = {};
    for (const c of await tx.select().from(s.consultant)) (consultantsBySpec[c.department] ??= []).push({ id: c.id, name: c.name });
    for (const c of NEW_CONSULTANTS) {
      const [r] = await tx.insert(s.consultant).values({ ...c, photoUrl: null }).returning({ id: s.consultant.id });
      note("consultant", r.id);
      consultantsBySpec[c.department].push({ id: r.id, name: c.name });
    }

    // ── patients + consent (registration) ──
    const pid: number[] = [];
    for (const [i, p] of PATIENTS.entries()) {
      const firstVisitDaysAgo = PAST.includes(i) ? PAST_DAYS[PAST.indexOf(i)] : 0;
      const clinicOpen = addMin(NOW, -5) > dayAt(0, "08:00");
      const regDaysAgo = clinicOpen && TODAY.includes(i) && i % 3 === 0 ? 0 : firstVisitDaysAgo + 3 + ((i * 7) % 60);
      const createdAt = regDaysAgo === 0 ? addMin(dayAt(0, "07:40"), i % 15) : dayAt(-regDaysAgo, ["09:05", "10:20", "11:35", "16:50", "17:15"][i % 5]);
      if (createdAt.getFullYear() !== NOW.getFullYear()) throw new Error("registration crosses a year boundary");
      let serial = 0;
      for (;;) {
        serial = Number((await one(sql`select nextval(pg_get_serial_sequence('patient','id')) as v`)).v);
        const taken = await one(sql`select count(*)::int n from patient where uhid = ${formatUhid(serial, createdAt)}`);
        if (taken.n === 0) break;
      }
      await tx.insert(s.patient).values({
        id: serial, uhid: formatUhid(serial, createdAt), name: p.name, age: p.age, sex: p.sex,
        phone: `${MARK_PHONE}${10001 + i}`, address: address(i), bloodGroup: p.blood, allergies: p.allergies ?? null, createdAt,
      });
      note("patient", serial);
      const [c] = await tx.insert(s.patientConsent).values({
        patientId: serial, purpose: REGISTRATION_CONSENT.purpose, textVersion: REGISTRATION_CONSENT.version,
        consentText: REGISTRATION_CONSENT.text, given: true, recordedAt: createdAt, recordedBy: frontDesk.id,
      }).returning({ id: s.patientConsent.id });
      note("patient_consent", c.id);
      pid.push(serial);
    }

    // Slot bookkeeping (never collide with any held slot).
    const held = new Set((await tx.execute(sql`select consultant_id, slot_at from appointment where status in ('booked','confirmed','arrived','seen','no_show')`)).rows.map((r: any) => `${r.consultant_id}|${new Date(r.slot_at).getTime()}`));
    const patientDay = new Set<string>();
    const dayKeyOf = (i: number, at: Date) => `${i}|${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`;
    const free = (consultantId: number, at: Date) => !held.has(`${consultantId}|${at.getTime()}`);
    const hold = (consultantId: number, at: Date) => held.add(`${consultantId}|${at.getTime()}`);

    const caseCounter: Record<string, number> = {};
    const nextCase = (spec: Spec) => { const n = (caseCounter[spec] = (caseCounter[spec] ?? -1) + 1); return CASES[spec][n % CASES[spec].length]; };
    const consultantFor = (spec: Spec, k: number) => { const list = consultantsBySpec[spec]; return list[k % list.length]; };

    // ── one OPD visit, carried through to `stage` ──
    type Stage = "waiting" | "vitals_done" | "in_consultation" | "consulted";
    const visit = async (i: number, start: Date, stage: Stage, consultant: { id: number }, cse: Case, k: number) => {
      const p = PATIENTS[i];
      const [e] = await tx.insert(s.encounter).values({ patientId: pid[i], type: "opd", department: p.spec, consultantId: consultant.id, startedAt: start, status: "waiting" }).returning({ id: s.encounter.id });
      note("encounter", e.id);
      const payer = k % 4 === 3 ? tpa[k % tpa.length] : cash;
      const [ep] = await tx.insert(s.encounterPayer).values({ encounterId: e.id, payerId: payer.id, policyNo: null }).returning({ id: s.encounterPayer.id });
      note("encounter_payer", ep.id);
      if (stage === "waiting") return e.id;
      const v = cse.vitals(p);
      // The app records the signed-in login on every vitals set (recordOpdVitals).
      const [vr] = await tx.insert(s.vitals).values({ encounterId: e.id, ...v, recordedAt: addMin(start, 8), recordedBy: nurse.id }).returning({ id: s.vitals.id });
      note("vitals", vr.id);
      if (stage === "vitals_done") { await tx.update(s.encounter).set({ status: "vitals_done" }).where(eq(s.encounter.id, e.id)); return e.id; }
      if (stage === "in_consultation") { await tx.update(s.encounter).set({ status: "in_consultation" }).where(eq(s.encounter.id, e.id)); return e.id; }

      // Signed consultation note in the specialty's template.
      const noteAt = addMin(start, 25);
      const payload: Record<string, string> = { ...cse.fields(p, start), _mode: "consult" };
      const templateKey = validate(p.spec, payload);
      const [n] = await tx.insert(s.clinicalNote).values({
        encounterId: e.id, templateKey, payload, createdAt: noteAt, signed: true,
        // The app stores the signed-in login; the only doctor login is linked to one consultant.
        authoredBy: doctor.consultantId === consultant.id ? doctor.id : null,
      }).returning({ id: s.clinicalNote.id });
      note("clinical_note", n.id);
      await tx.update(s.encounter).set({ status: "consulted" }).where(eq(s.encounter.id, e.id));

      for (const [j, d] of cse.rx.entries()) {
        const item = rxItem(d.drug);
        const [r] = await tx.insert(s.prescription).values({ encounterId: e.id, drugId: item?.id ?? null, drugName: item ? drugLabel(item) : d.drug, dose: d.dose, frequency: d.freq, duration: d.dur, quantity: d.qty, orderedAt: addMin(start, 35 + 3 * j) }).returning({ id: s.prescription.id });
        note("prescription", r.id);
      }
      for (const [j, testName] of cse.labs.entries()) {
        const orderedAt = addMin(start, 30 + 3 * j);
        const [lo] = await tx.insert(s.labOrder).values({ encounterId: e.id, testName, rate: svc(testName).rate, orderedAt }).returning({ id: s.labOrder.id });
        note("lab_order", lo.id);
        const collectedAt = addMin(orderedAt, 25), enteredAt = addMin(collectedAt, 90), validatedAt = addMin(enteredAt, 40);
        // Leave the last few visits' work in progress, as a real bench would be.
        const keepPending = k % 7 === 0;
        if (collectedAt > NOW) continue;
        let serial = 0;
        for (;;) {
          serial = Number((await one(sql`select nextval(pg_get_serial_sequence('lab_sample','id')) as v`)).v);
          if ((await one(sql`select count(*)::int n from lab_sample where sample_no = ${sampleNo(serial, collectedAt)}`)).n === 0) break;
        }
        const t = templateFor(testName);
        await tx.insert(s.labSample).values({ id: serial, labOrderId: lo.id, sampleNo: sampleNo(serial, collectedAt), specimen: t.specimen, collectedAt, collectedBy: lab.id });
        note("lab_sample", serial);
        if (enteredAt > NOW || (keepPending && j === 0)) continue;
        const release = validatedAt <= NOW && !keepPending;
        for (const a of t.analytes) {
          const value = cse.abnormal?.[a.name] ?? normalValue(a, p, testName);
          if (value == null) continue;
          if (a.kind === "choice" && !a.options.includes(value)) throw new Error(`${testName}/${a.name}: "${value}" not an option`);
          const [lr] = await tx.insert(s.labResult).values({
            labOrderId: lo.id, analyte: a.name, value, unit: a.kind === "numeric" ? (a.unit ?? null) : null,
            refRange: refText(a, p.sex), flag: deriveFlag(a, value, p.sex), enteredAt, enteredBy: lab.id,
            validatedAt: release ? validatedAt : null, validatedBy: release ? lab.id : null,
          }).returning({ id: s.labResult.id });
          note("lab_result", lr.id);
        }
      }
      if (cse.imaging) {
        const im = cse.imaging, orderedAt = addMin(start, 32);
        const modality = inferModality(im.study);
        const performedAt = addMin(orderedAt, 45), reportedAt = addMin(performedAt, 50);
        const stageR = reportedAt <= NOW && k % 5 !== 1 ? "reported" : performedAt <= NOW && k % 5 !== 2 ? "performed" : "ordered";
        const [ro] = await tx.insert(s.radiologyOrder).values({
          encounterId: e.id, studyName: im.study, modality, rate: svc(im.study).rate, clinicalHistory: im.history.slice(0, 500),
          orderedAt, status: stageR, performedAt: stageR === "ordered" ? null : performedAt,
        }).returning({ id: s.radiologyOrder.id });
        note("radiology_order", ro.id);
        if (stageR === "reported") {
          const [rr] = await tx.insert(s.radiologyReport).values({ radiologyOrderId: ro.id, technique: defaultTechnique(im.study, modality), findings: im.findings, impression: im.impression, reportedAt, reportedBy: consultant.id }).returning({ id: s.radiologyReport.id });
          note("radiology_report", rr.id);
        }
      }
      return e.id;
    };

    // ── completed visits over the last 14 days ──
    const pastVisits: { i: number; enc: number; start: Date; consultantId: number; cse: Case }[] = [];
    for (const [k, i] of PAST.entries()) {
      const spec = PATIENTS[i].spec, cse = nextCase(spec), consultant = consultantFor(spec, k);
      const fromAppointment = k % 3 === 0;
      let start: Date;
      if (fromAppointment) {
        // Booked earlier, arrived a few minutes before the slot, then seen.
        let slot = dayAt(-PAST_DAYS[k], SLOT_TIMES[(k * 5) % SLOT_TIMES.length]);
        for (let t = 0; !free(consultant.id, slot) && t < SLOT_TIMES.length; t++) slot = dayAt(-PAST_DAYS[k], SLOT_TIMES[(k * 5 + t + 1) % SLOT_TIMES.length]);
        if (!free(consultant.id, slot)) throw new Error("no free past slot");
        hold(consultant.id, slot);
        start = addMin(slot, -6);
        const enc = await visit(i, start, "consulted", consultant, cse, k);
        const [a] = await tx.insert(s.appointment).values({ patientId: pid[i], consultantId: consultant.id, department: PATIENTS[i].spec, slotAt: slot, status: "seen", reason: cse.fields(PATIENTS[i], start).chief_complaint.replace(/\.$/, ""), statusAt: addMin(start, 25), encounterId: enc, createdAt: addMin(slot, -(2 + (k % 3)) * 24 * 60 - 90) }).returning({ id: s.appointment.id });
        note("appointment", a.id);
        pastVisits.push({ i, enc, start, consultantId: consultant.id, cse });
      } else {
        start = dayAt(-PAST_DAYS[k], MORNING[k % MORNING.length]);
        const enc = await visit(i, start, "consulted", consultant, cse, k);
        pastVisits.push({ i, enc, start, consultantId: consultant.id, cse });
      }
    }

    // ── today's OPD queue (arrivals between 08:00 and now − 5 min) ──
    const open = dayAt(0, "08:00");
    const lastArrival = addMin(NOW, -5);
    if (lastArrival > open) {
      const span = lastArrival.getTime() - open.getTime();
      const stages: Stage[] = ["consulted", "consulted", "consulted", "in_consultation", "vitals_done", "vitals_done", "vitals_done", "vitals_done", "waiting", "waiting", "waiting", "waiting"];
      const busy = new Set<number>();
      for (const [k, i] of TODAY.entries()) {
        let at = new Date(open.getTime() + (span * (k + 0.5)) / TODAY.length);
        at = new Date(Math.floor(at.getTime() / 300_000) * 300_000);
        // A consultant has at most one patient in consultation.
        let stage = stages[k];
        const spec = PATIENTS[i].spec;
        let consultant = consultantFor(spec, k + 1);
        if (stage === "in_consultation" && busy.has(consultant.id)) stage = "vitals_done";
        if (stage === "in_consultation") busy.add(consultant.id);
        // Later stages need time to have passed.
        if (stage === "consulted" && addMin(at, 25) > NOW) stage = "vitals_done";
        if (stage === "vitals_done" && addMin(at, 8) > NOW) stage = "waiting";
        await visit(i, at, stage, consultant, nextCase(spec), 100 + k);
      }
    } else console.log("before 08:05 IST: no queue for today");

    // ── follow-ups on past visits ──
    const fu = [0, 2, 4, 6, 9, 11, 13, 15, 18, 21].map((x) => pastVisits[x]).filter(Boolean);
    let booked = 0;
    for (const [j, pv] of fu.entries()) {
      const days = j % 3 === 2 ? 14 : 7;
      const dueOn = localMidnight(new Date(pv.start.getTime() + days * 86_400_000));
      const createdAt = addMin(pv.start, 27);
      const [f] = await tx.insert(s.followUp).values({ patientId: pid[pv.i], encounterId: pv.enc, consultantId: pv.consultantId, dueOn, instructions: pv.cse.followUp ?? "Review in the clinic with the reports of this visit.", status: "recommended", createdBy: doctor.id, createdAt }).returning({ id: s.followUp.id });
      note("follow_up", f.id);
      // Book two of the ones still ahead into real appointments.
      if (booked < 2 && dueOn > NOW && dueOn.getDay() !== 0) {
        for (const hhmm of SLOT_TIMES) {
          const slot = new Date(dueOn.getFullYear(), dueOn.getMonth(), dueOn.getDate(), Number(hhmm.slice(0, 2)), Number(hhmm.slice(3)));
          if (!free(pv.consultantId, slot)) continue;
          hold(pv.consultantId, slot);
          patientDay.add(dayKeyOf(pv.i, slot));
          const bookedAt = addMin(NOW, -(60 + 30 * booked));
          const [a] = await tx.insert(s.appointment).values({ patientId: pid[pv.i], consultantId: pv.consultantId, department: PATIENTS[pv.i].spec, slotAt: slot, status: "booked", reason: "Follow-up review", createdAt: bookedAt }).returning({ id: s.appointment.id });
          note("appointment", a.id);
          await tx.update(s.followUp).set({ status: "booked", appointmentId: a.id, statusAt: bookedAt }).where(eq(s.followUp.id, f.id));
          booked++;
          break;
        }
      }
    }

    // ── appointments: upcoming week, plus a few past no-shows and cancellations ──
    const REASONS: Record<Spec, string[]> = {
      "General Medicine": ["Diabetes review", "Blood pressure check", "Fever", "Routine health check-up", "Thyroid review"],
      Orthopaedics: ["Knee pain", "Back pain review", "Fracture follow-up", "Shoulder pain"],
      "Obstetrics & Gynaecology": ["Antenatal check-up", "Irregular periods", "Postnatal review", "Scan review"],
      Paediatrics: ["Immunisation review", "Fever", "Growth check", "Cough and cold"],
    };
    const apptPatients = [...APPT_ONLY, ...PAST];
    let made = 0;
    for (let d = 0; d <= 7 && made < 30; d++) {
      const day = dayAt(d, "00:00");
      if (day.getDay() === 0) continue; // no Sunday clinic
      const perDay = d === 0 ? 3 : 5;
      for (let n = 0; n < perDay && made < 30; n++) {
        const i = apptPatients[(made * 7) % apptPatients.length];
        const spec = PATIENTS[i].spec, consultant = consultantFor(spec, made);
        let slot: Date | null = null;
        for (let t = 0; t < SLOT_TIMES.length; t++) {
          const hhmm = SLOT_TIMES[(made * 5 + t) % SLOT_TIMES.length];
          const cand = dayAt(d, hhmm);
          if (cand.getTime() <= NOW.getTime() + 30 * 60_000) continue;
          if (free(consultant.id, cand)) { slot = cand; break; }
        }
        if (!slot || patientDay.has(dayKeyOf(i, slot))) continue;
        hold(consultant.id, slot);
        patientDay.add(dayKeyOf(i, slot));
        const createdAt = addMin(NOW, -(60 * (1 + (made % 72))));
        const confirmed = made % 3 === 0;
        const [a] = await tx.insert(s.appointment).values({ patientId: pid[i], consultantId: consultant.id, department: spec, slotAt: slot, status: confirmed ? "confirmed" : "booked", reason: pick(REASONS[spec]), statusAt: confirmed ? addMin(createdAt, 120) : null, createdAt }).returning({ id: s.appointment.id });
        note("appointment", a.id);
        made++;
      }
    }
    for (let m = 0; m < 6; m++) {
      const i = APPT_ONLY[m % APPT_ONLY.length], spec = PATIENTS[i].spec, consultant = consultantFor(spec, m + 1);
      const daysAgo = 2 + m * 2;
      let slot = dayAt(-daysAgo, SLOT_TIMES[(m * 3 + 2) % SLOT_TIMES.length]);
      for (let t = 0; !free(consultant.id, slot) && t < SLOT_TIMES.length; t++) slot = dayAt(-daysAgo, SLOT_TIMES[(m * 3 + 3 + t) % SLOT_TIMES.length]);
      const createdAt = addMin(slot, -3 * 24 * 60);
      if (m < 3) {
        if (!free(consultant.id, slot)) continue;
        hold(consultant.id, slot);
        const [a] = await tx.insert(s.appointment).values({ patientId: pid[i], consultantId: consultant.id, department: spec, slotAt: slot, status: "no_show", reason: pick(REASONS[spec]), statusAt: addMin(slot, 150), createdAt }).returning({ id: s.appointment.id });
        note("appointment", a.id);
      } else {
        // A cancelled booking does not hold its slot.
        const [a] = await tx.insert(s.appointment).values({ patientId: pid[i], consultantId: consultant.id, department: spec, slotAt: slot, status: "cancelled", reason: pick(REASONS[spec]), cancelReason: CANCEL_REASONS[m % CANCEL_REASONS.length], statusAt: addMin(createdAt, 24 * 60), createdAt }).returning({ id: s.appointment.id });
        note("appointment", a.id);
      }
    }

    // ── post-insert checks inside the transaction ──
    const check = async (label: string, q: any) => { const r = await one(q); if (Number(r.n) !== 0) throw new Error(`check failed: ${label} (${r.n})`); };
    await check("encounter without payer", sql`select count(*)::int n from encounter e where e.id in (${idList(manifest.encounter)}) and not exists (select 1 from encounter_payer p where p.encounter_id = e.id)`);
    await check("duplicate held slot", sql`select count(*)::int n from (select consultant_id, slot_at from appointment where status in ('booked','confirmed','arrived','seen','no_show') group by 1,2 having count(*) > 1) x`);
    await check("vitals_done without vitals", sql`select count(*)::int n from encounter e where e.id in (${idList(manifest.encounter)}) and e.status = 'vitals_done' and not exists (select 1 from vitals v where v.encounter_id = e.id)`);
    await check("consulted without one signed note", sql`select count(*)::int n from encounter e where e.status = 'consulted' and e.id in (${idList(manifest.encounter)}) and (select count(*) from clinical_note n where n.encounter_id = e.id and n.signed) <> 1`);
    await check("anything in the future", sql`select count(*)::int n from encounter where id in (${idList(manifest.encounter)}) and started_at > now()`);

    const summary = Object.fromEntries(Object.entries(manifest).map(([k, v]) => [k, v.length]));
    console.log("inserted:", JSON.stringify(summary));
    const byStatus = (await tx.execute(sql`select status, count(*)::int n from encounter where id in (${idList(manifest.encounter)}) group by 1 order by 1`)).rows;
    console.log("new encounters by status:", JSON.stringify(byStatus));
    const apptBy = (await tx.execute(sql`select status, count(*)::int n from appointment where id in (${idList(manifest.appointment)}) group by 1 order by 1`)).rows;
    console.log("new appointments by status:", JSON.stringify(apptBy));
    const flags = (await tx.execute(sql`select flag, count(*)::int n from lab_result where id in (${idList(manifest.lab_result)}) group by 1 order by 1`)).rows;
    console.log("new lab results by flag:", JSON.stringify(flags));
    if (!COMMIT) throw new Error("__ROLLBACK__");
  }).catch((e) => { if (e.message !== "__ROLLBACK__") throw e; console.log("rolled back (no --commit)"); });

  if (COMMIT) {
    fs.mkdirSync("backups", { recursive: true });
    const file = `backups/testdata-${schemaName}-${NOW.toISOString().replace(/[:.]/g, "-")}.json`;
    fs.writeFileSync(file, JSON.stringify({ at: NOW.toISOString(), schema: schemaName, manifest }, null, 1));
    console.log(`committed. manifest of inserted ids: ${file}`);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error("FAILED:", failureMessage(e)); process.exit(1); });
