import { expect, test, type Locator, type Page } from "@playwright/test";
import { landingFor } from "../src/lib/access";
import { ROLE_LABEL } from "../src/lib/role-labels";
import { getTemplate } from "../src/lib/templates";
import { RUN, bookWalkIn, expectNoteStartsEmpty, noteForm, openConsultation, registerPatient, signInAs, signNote } from "./support/journey";
import { pageShown, panel, pickProfile, rx } from "./support/ui";

/**
 * The specialty templates of 30 Nov 2026, through the screens, on the demo
 * seed (which turns the specialties on and seeds consultants, their doctor
 * logins and a consultation tariff for each): the four of migration 0036
 * (Cardiology, ENT, General Surgery, Dermatology) and the twelve of 0037
 * (Neurology, Nephrology, Gastroenterology, Pulmonology, Endocrinology,
 * Rheumatology, Medical Oncology, Psychiatry, Urology, Dental,
 * Anaesthesiology, Physiotherapy), one data-driven case each:
 *
 * 1. Masters, Specialties lists all sixteen, each in its own template, those
 *    that operate (ENT, General Surgery, Urology, Dental) performing surgery
 *    and the others not, and offers the sixteen templates for any specialty.
 * 2. For each: the front desk books a walk-in with the specialty's (first)
 *    demo consultant; that consultant's own login opens the consultation,
 *    which shows the specialty's note, empty, with the template's sections in
 *    order and its own fields; a few fields are filled, the screen reloaded,
 *    and the unsigned draft comes back as typed (NoteDraftKeeper); a number
 *    out of range is refused by the server with the form kept; the note signs
 *    in the consultant's name and shows the values; the printed prescription
 *    quotes its diagnosis and plan.
 *
 * tests/specialty.spec.ts, tests/specialty-fields.spec.ts and
 * tests/cross-specialty.spec.ts create Geriatric Medicine (not seeded) and
 * leave these alone. As a safeguard, the first test still puts each of them
 * back on its own template (and active) when it finds it elsewhere, so this
 * file does not depend on what ran before it.
 *
 * WRITES DATA: sixteen patients and their visits and signed notes; may set a
 * specialty's template back to its own. Run on a disposable copy of a freshly
 * seeded database.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(6 * 60_000);

type Entry = { label: string; value: string };

const CASES = [
  {
    specialty: "Cardiology",
    key: "cardiology",
    consultant: "Dr. Rajesh Krishnamurthy",
    template: "Cardiology Consultation Note",
    surgery: false,
    patient: { name: "Venkataramana Murthy", age: "58", sex: "Male" as const },
    fields: ["Chest Pain Character", "Dyspnoea (NYHA Class)", "BP Right Arm Systolic (mmHg)", "BP Left Arm Systolic (mmHg)", "Murmur Grade", "Echo: LV Ejection Fraction (%)", "Risk Score"],
    typed: [{ label: "BP Right Arm Systolic (mmHg)", value: "148" }, { label: "Heart Sounds", value: "S1 S2 heard, no S3." }] as Entry[],
    chosen: [{ label: "Dyspnoea (NYHA Class)", value: "NYHA II: slight limitation, breathless on ordinary activity" }, { label: "Murmur", value: "Absent" }] as Entry[],
    bad: { label: "Echo: LV Ejection Fraction (%)", value: "95", error: "Echo: LV Ejection Fraction (%) must be between 5 and 85." },
    complaint: "Chest heaviness on climbing stairs for two weeks.",
    diagnosis: "Chronic stable angina, NYHA class II.",
    plan: "Aspirin, atorvastatin and metoprolol. TMT and echo. Review with reports.",
  },
  {
    specialty: "ENT",
    key: "ent",
    consultant: "Dr. Prashanth Shetty",
    template: "ENT Consultation Note",
    surgery: true,
    patient: { name: "Lavanya Hegde", age: "29", sex: "Female" as const },
    fields: ["Tympanic Membrane, Right Ear", "Tympanic Membrane, Left Ear", "Rinne, Right Ear", "Rinne, Left Ear", "Weber", "Ear Discharge Side", "Septum", "Tonsils (Grade)", "Indirect Laryngoscopy"],
    typed: [{ label: "Tympanic Membrane, Right Ear", value: "Central perforation, anteroinferior quadrant, middle ear mucosa pale." }] as Entry[],
    chosen: [{ label: "Ear Discharge Side", value: "Right" }, { label: "Rinne, Right Ear", value: "Negative" }, { label: "Weber", value: "Lateralised to right" }] as Entry[],
    bad: null,
    complaint: "Discharge from the right ear on and off for one year.",
    diagnosis: "Chronic otitis media, mucosal type, right ear.",
    plan: "Aural toilet, antibiotic ear drops, dry ear precautions. Pure tone audiometry.",
  },
  {
    specialty: "General Surgery",
    key: "general-surgery",
    consultant: "Dr. Suresh Babu Naidu",
    template: "General Surgery Consultation Note",
    surgery: true,
    patient: { name: "Ramaiah Gowda", age: "47", sex: "Male" as const },
    fields: ["Guarding / Rigidity", "Hernial Orifices", "Per Rectal (P/R)", "Consistency", "Mobility", "Tenderness of Lump", "Surgery Advised", "Urgency", "Consent Counselling"],
    typed: [{ label: "Size (cm)", value: "4 x 3, reducible, positive cough impulse" }] as Entry[],
    chosen: [{ label: "Hernial Orifices", value: "Inguinal hernia, right" }, { label: "Surgery Advised", value: "Yes" }, { label: "Urgency", value: "Elective" }] as Entry[],
    bad: null,
    complaint: "Swelling in the right groin for six months, more on standing.",
    diagnosis: "Right indirect inguinal hernia, reducible.",
    plan: "Elective open mesh hernioplasty. Pre-anaesthetic check-up and routine investigations.",
  },
  {
    specialty: "Dermatology",
    key: "dermatology",
    consultant: "Dr. Ayesha Fathima",
    template: "Dermatology Consultation Note",
    surgery: false,
    patient: { name: "Shreya Kulkarni", age: "34", sex: "Female" as const },
    fields: ["Primary Lesion", "Distribution Pattern", "Symmetry", "Configuration", "Body Surface Area Involved (%)", "Wood's Lamp", "KOH Mount", "Auspitz Sign", "Severity Score"],
    typed: [{ label: "Body Surface Area Involved (%)", value: "8" }] as Entry[],
    chosen: [{ label: "Primary Lesion", value: "Plaque" }, { label: "Distribution Pattern", value: "Extensor" }, { label: "Symmetry", value: "Symmetrical" }] as Entry[],
    bad: { label: "Body Surface Area Involved (%)", value: "120", error: "Body Surface Area Involved (%) must be between 0 and 100." },
    complaint: "Itchy scaly patches on both elbows and knees for three months.",
    diagnosis: "Chronic plaque psoriasis.",
    plan: "Topical steroid with salicylic acid, emollients. Review in four weeks.",
  },
  // Migration 0037: the twelve, each opened by the first of its two demo consultants.
  {
    specialty: "Neurology",
    key: "neurology",
    consultant: "Dr. Vivek Menon",
    template: "Neurology Consultation Note",
    surgery: false,
    patient: { name: "Shankar Rao Deshpande", age: "63", sex: "Male" as const },
    fields: ["Seizure Type", "Weakness (Side)", "GCS Eye (E 1–4)", "MMSE Score (0–30)", "Power (MRC 0–5), Right Upper Limb", "Plantar Response, Right", "NIHSS Score (0–42)", "Modified Rankin Scale (0–6)"],
    typed: [{ label: "Power (MRC 0–5), Right Upper Limb", value: "3" }, { label: "NIHSS Score (0–42)", value: "6" }] as Entry[],
    chosen: [{ label: "Weakness (Side)", value: "Right side" }, { label: "Plantar Response, Right", value: "Extensor" }] as Entry[],
    bad: { label: "NIHSS Score (0–42)", value: "50", error: "NIHSS Score (0–42) must be between 0 and 42." },
    complaint: "Sudden weakness of the right arm and leg since this morning, with slurred speech.",
    diagnosis: "Acute ischaemic stroke, left middle cerebral artery territory.",
    plan: "CT brain, aspirin once haemorrhage is excluded, statin, swallow assessment and physiotherapy.",
  },
  {
    specialty: "Nephrology",
    key: "nephrology",
    consultant: "Dr. Sanjay Deshmukh",
    template: "Nephrology Consultation Note",
    surgery: false,
    patient: { name: "Gangadhar Bhosale", age: "61", sex: "Male" as const },
    fields: ["Oedema", "Frothy Urine", "BP Systolic (mmHg)", "eGFR (mL/min/1.73 m²)", "CKD Stage (KDIGO)", "Urine Protein (Dipstick)", "Dialysis Modality", "Kidney Disease Category"],
    typed: [{ label: "BP Systolic (mmHg)", value: "156" }, { label: "eGFR (mL/min/1.73 m²)", value: "38" }] as Entry[],
    chosen: [{ label: "Frothy Urine", value: "Present" }, { label: "CKD Stage (KDIGO)", value: "G3b: 30–44" }] as Entry[],
    bad: { label: "eGFR (mL/min/1.73 m²)", value: "250", error: "eGFR (mL/min/1.73 m²) must be between 0 and 200." },
    complaint: "Swelling of both feet and frothy urine for two months; diabetic for twelve years.",
    diagnosis: "Chronic kidney disease stage G3b, diabetic kidney disease.",
    plan: "Urine ACR, renal ultrasound, ACE inhibitor, sugar and BP control, no NSAIDs. Review in four weeks.",
  },
  {
    specialty: "Gastroenterology",
    key: "gastroenterology",
    consultant: "Dr. Gaurav Malhotra",
    template: "Gastroenterology Consultation Note",
    surgery: false,
    patient: { name: "Ramdas Shinde", age: "52", sex: "Male" as const },
    fields: ["Abdominal Pain Site", "Haematemesis", "Melaena", "Icterus", "Ascites", "Total Bilirubin (mg/dL)", "Child-Pugh Class", "MELD Score", "Procedure Advised"],
    typed: [{ label: "Total Bilirubin (mg/dL)", value: "3.2" }, { label: "MELD Score", value: "14" }] as Entry[],
    chosen: [{ label: "Melaena", value: "Present" }, { label: "Ascites", value: "Moderate, shifting dullness" }, { label: "Procedure Advised", value: "Upper GI endoscopy" }] as Entry[],
    bad: { label: "MELD Score", value: "45", error: "MELD Score must be between 6 and 40." },
    complaint: "Black stools for three days and increasing abdominal distension; drinks alcohol daily.",
    diagnosis: "Alcohol-related cirrhosis with ascites and suspected variceal bleed.",
    plan: "Upper GI endoscopy, IV terlipressin and PPI, diuretics, abstinence counselling. Review with reports.",
  },
  {
    specialty: "Pulmonology",
    key: "pulmonology",
    consultant: "Dr. Manpreet Singh Gill",
    template: "Pulmonology Consultation Note",
    surgery: false,
    patient: { name: "Baldev Singh Rana", age: "67", sex: "Male" as const },
    fields: ["Breathlessness (mMRC Grade)", "Pack-Years", "SpO2 on Room Air (%)", "Breath Sounds, Right", "Added Sounds, Left", "PFT Pattern", "FEV1/FVC (%)", "Sputum CBNAAT (Xpert MTB/RIF)"],
    typed: [{ label: "SpO2 on Room Air (%)", value: "93" }, { label: "FEV1/FVC (%)", value: "58" }] as Entry[],
    chosen: [{ label: "Breathlessness (mMRC Grade)", value: "Grade 2: walks slower than peers, or stops at own pace" }, { label: "PFT Pattern", value: "Obstructive" }] as Entry[],
    bad: { label: "SpO2 on Room Air (%)", value: "120", error: "SpO2 on Room Air (%) must be between 50 and 100." },
    complaint: "Breathlessness on walking and morning cough with sputum for two years; smoker for forty years.",
    diagnosis: "Chronic obstructive pulmonary disease, moderate.",
    plan: "LAMA and LABA inhaler with the technique taught, smoking cessation, influenza and pneumococcal vaccines.",
  },
  {
    specialty: "Endocrinology",
    key: "endocrinology",
    consultant: "Dr. Ritu Saxena",
    template: "Endocrinology Consultation Note",
    surgery: false,
    patient: { name: "Sushila Agrawal", age: "54", sex: "Female" as const },
    fields: ["Polyuria / Polydipsia", "Diabetes Type", "Retinopathy", "Monofilament Sensation", "HbA1c (%)", "TSH (mIU/L)", "Glycaemic Target"],
    typed: [{ label: "HbA1c (%)", value: "9.4" }] as Entry[],
    chosen: [{ label: "Diabetes Type", value: "Type 2" }, { label: "Monofilament Sensation", value: "Reduced, both feet" }] as Entry[],
    bad: { label: "HbA1c (%)", value: "25", error: "HbA1c (%) must be between 3 and 20." },
    complaint: "High sugars despite tablets for eight years, with burning in both feet.",
    diagnosis: "Type 2 diabetes mellitus, uncontrolled, with peripheral neuropathy.",
    plan: "Add basal insulin at bedtime, continue metformin, foot care education, retinal screening. Review in four weeks.",
  },
  {
    specialty: "Rheumatology",
    key: "rheumatology",
    consultant: "Dr. Smita Bhattacharya",
    template: "Rheumatology Consultation Note",
    surgery: false,
    patient: { name: "Mrinalini Dutta", age: "42", sex: "Female" as const },
    fields: ["Joint Pain Pattern", "Morning Stiffness (minutes)", "Tender Joint Count (0–28)", "Swollen Joint Count (0–28)", "Rheumatoid Factor", "Anti-CCP", "DAS28 Score"],
    typed: [{ label: "Tender Joint Count (0–28)", value: "8" }, { label: "Swollen Joint Count (0–28)", value: "5" }] as Entry[],
    chosen: [{ label: "Joint Pain Pattern", value: "Polyarthritis, symmetrical" }, { label: "Anti-CCP", value: "Positive" }] as Entry[],
    bad: { label: "Tender Joint Count (0–28)", value: "30", error: "Tender Joint Count (0–28) must be between 0 and 28." },
    complaint: "Pain and swelling of the small joints of both hands for four months, stiff for an hour every morning.",
    diagnosis: "Rheumatoid arthritis, seropositive, moderate activity.",
    plan: "Methotrexate weekly with folic acid, a short course of low-dose prednisolone, LFT and CBC monitoring.",
  },
  {
    specialty: "Medical Oncology",
    key: "medical-oncology",
    consultant: "Dr. Ashok Varghese",
    template: "Medical Oncology Consultation Note",
    surgery: false,
    patient: { name: "Annamma Kuriakose", age: "56", sex: "Female" as const },
    fields: ["Visit Type", "Stage Group", "ECOG Performance Status", "ANC (/mm³)", "Treatment Intent", "Regimen", "Cycle Number", "Dose Modification"],
    typed: [{ label: "Regimen", value: "Paclitaxel and carboplatin, three-weekly" }, { label: "Cycle Number", value: "3" }] as Entry[],
    chosen: [{ label: "ECOG Performance Status", value: "ECOG 1: restricted in strenuous activity, does light work" }, { label: "Treatment Intent", value: "Adjuvant" }] as Entry[],
    bad: { label: "Cycle Number", value: "0", error: "Cycle Number must be between 1 and 100." },
    complaint: "Due for the third cycle of chemotherapy after surgery for ovarian cancer; mild tingling in the feet.",
    diagnosis: "Carcinoma ovary, stage IIIA, on adjuvant chemotherapy.",
    plan: "Cycle 3 today if the counts allow, antiemetic cover, neuropathy watch. Next cycle in three weeks.",
  },
  {
    specialty: "Psychiatry",
    key: "psychiatry",
    consultant: "Dr. Ananya Rathore",
    template: "Psychiatry Consultation Note",
    surgery: false,
    patient: { name: "Kunal Bhatnagar", age: "31", sex: "Male" as const },
    fields: ["Affect", "Suicidal Ideation", "Insight", "Risk to Self", "PHQ-9 Score (0–27)", "GAD-7 Score (0–21)"],
    typed: [{ label: "PHQ-9 Score (0–27)", value: "18" }] as Entry[],
    chosen: [{ label: "Suicidal Ideation", value: "Passive: wishes to be dead, no intent" }, { label: "Risk to Self", value: "Medium" }] as Entry[],
    bad: { label: "PHQ-9 Score (0–27)", value: "30", error: "PHQ-9 Score (0–27) must be between 0 and 27." },
    complaint: "Low mood, poor sleep and loss of interest in work for two months after losing his job.",
    diagnosis: "Moderately severe depressive episode without psychotic symptoms.",
    plan: "Sertraline 50 mg at night, a safety plan with the family, supportive psychotherapy. Review in two weeks.",
  },
  {
    specialty: "Urology",
    key: "urology",
    consultant: "Dr. Vinod Chauhan",
    template: "Urology Consultation Note",
    surgery: true,
    patient: { name: "Prabhakar Joshi", age: "68", sex: "Male" as const },
    fields: ["Urinary Stream", "Nocturia (times per night)", "DRE: Prostate Size", "IPSS Score (0–35)", "Post-void Residual (mL)", "PSA (ng/mL)", "Surgery Advised", "Urgency of Surgery"],
    typed: [{ label: "IPSS Score (0–35)", value: "22" }, { label: "Post-void Residual (mL)", value: "140" }] as Entry[],
    chosen: [{ label: "DRE: Prostate Size", value: "Grade II enlargement" }, { label: "Surgery Advised", value: "Yes" }] as Entry[],
    bad: { label: "IPSS Score (0–35)", value: "40", error: "IPSS Score (0–35) must be between 0 and 35." },
    complaint: "Poor stream, up four times at night to pass urine and a feeling of incomplete emptying for a year.",
    diagnosis: "Benign prostatic hyperplasia with significant lower urinary tract symptoms.",
    plan: "Tamsulosin and dutasteride; TURP advised as the residual urine is high. Pre-anaesthetic check-up.",
  },
  {
    specialty: "Dental",
    key: "dental",
    consultant: "Dr. Amit Thakkar",
    template: "Dental Consultation Note",
    surgery: true,
    patient: { name: "Harshada Pendse", age: "24", sex: "Female" as const },
    fields: ["Tooth Pain", "Mouth Opening (mm)", "Teeth Involved (FDI)", "Tenderness on Percussion", "Pulp Vitality Test", "Procedure", "Local Anaesthetic Used"],
    typed: [{ label: "Teeth Involved (FDI)", value: "38" }, { label: "Mouth Opening (mm)", value: "32" }] as Entry[],
    chosen: [{ label: "Tooth Pain", value: "Spontaneous, throbbing" }, { label: "Procedure", value: "Surgical extraction" }] as Entry[],
    bad: { label: "Mouth Opening (mm)", value: "95", error: "Mouth Opening (mm) must be between 0 and 80." },
    complaint: "Pain and swelling behind the lower left back tooth for five days, with difficulty opening the mouth.",
    diagnosis: "Pericoronitis with a mesioangular impacted 38.",
    plan: "Irrigation, amoxicillin and metronidazole, analgesics; surgical removal of 38 once the trismus settles.",
  },
  {
    specialty: "Anaesthesiology",
    key: "anaesthesiology",
    consultant: "Dr. Girish Bhat",
    template: "Anaesthesiology Consultation Note",
    surgery: false,
    patient: { name: "Lata Ambekar", age: "48", sex: "Female" as const },
    fields: ["Proposed Surgery", "Mallampati Class", "Mouth Opening (cm)", "STOP-BANG Score (0–8)", "ASA Physical Status", "Anaesthesia Technique", "Fitness for Anaesthesia"],
    typed: [{ label: "Proposed Surgery", value: "Laparoscopic cholecystectomy" }, { label: "STOP-BANG Score (0–8)", value: "3" }] as Entry[],
    chosen: [{ label: "Mallampati Class", value: "Class II: soft palate, fauces, uvula" }, { label: "ASA Physical Status", value: "ASA II: mild systemic disease" }] as Entry[],
    bad: { label: "STOP-BANG Score (0–8)", value: "9", error: "STOP-BANG Score (0–8) must be between 0 and 8." },
    complaint: "Pre-anaesthetic check-up before laparoscopic cholecystectomy; hypothyroid on thyroxine.",
    diagnosis: "Symptomatic gallstone disease for laparoscopic cholecystectomy; hypothyroidism controlled.",
    plan: "Fit for general anaesthesia, ASA II. Nil by mouth from midnight, thyroxine on the morning of surgery.",
  },
  {
    specialty: "Physiotherapy",
    key: "physiotherapy",
    // A physiotherapist, not a registered medical practitioner: no "Dr." (see CONSULTANTS in the seed).
    consultant: "Nilesh Kadam",
    template: "Physiotherapy Consultation Note",
    surgery: false,
    patient: { name: "Vaishali Kolhe", age: "45", sex: "Female" as const },
    fields: ["Site of Pain", "Pain Score (VAS 0–10)", "Gait", "Key Muscle Power (MRC 0–5)", "Barthel Index (0–100)", "Main Modality", "Sessions per Week"],
    typed: [{ label: "Pain Score (VAS 0–10)", value: "6" }, { label: "Sessions per Week", value: "3" }] as Entry[],
    chosen: [{ label: "Gait", value: "Antalgic" }, { label: "Main Modality", value: "IFT" }] as Entry[],
    bad: { label: "Pain Score (VAS 0–10)", value: "12", error: "Pain Score (VAS 0–10) must be between 0 and 10." },
    complaint: "Low back pain going down the left leg for six weeks, worse on sitting.",
    diagnosis: "Lumbar radiculopathy, left L5, mechanical.",
    plan: "IFT, McKenzie extension exercises, core strengthening and ergonomic advice. Three sessions a week for four weeks.",
  },
];

/** A textbox, select or number of the note form by its label (a required one's label says so to screen readers). */
const noteField = (form: Locator, label: string) => {
  const name = new RegExp(`^${rx(label)}( \\(required\\))?$`);
  const control = form.getByRole("textbox", { name }).or(form.getByRole("combobox", { name })).or(form.getByRole("spinbutton", { name }));
  return form.locator(`[name^="f_"]`).and(control);
};

/** The specialty's row in Masters, Specialties. */
const specialtyRow = (page: Page, name: string) =>
  panel(page, /^Specialties \(/).getByRole("row").filter({ has: page.getByRole("cell", { name, exact: true }) });

/** Sign in from /login as one named demo login (its button reads "<name>, <role label>"), and wait for the role's landing screen. */
async function signInAsLogin(page: Page, name: string, role: "doctor") {
  await page.goto("/login");
  await pickProfile(page, new RegExp(`^${rx(name)}, ${rx(ROLE_LABEL[role])}$`));
  const landing = landingFor(role);
  await page.waitForURL((url) => url.pathname === landing);
}

/** The unsigned note's draft as NoteDraftKeeper has kept it in this tab, or null. */
async function keptDraft(page: Page): Promise<Record<string, string> | null> {
  return await page.evaluate(() => {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i) ?? "";
      if (key.startsWith("rfhms-note-draft:consult-")) return (JSON.parse(sessionStorage.getItem(key) ?? "{}").values ?? null) as Record<string, string> | null;
    }
    return null;
  });
}

test("Masters, Specialties: the sixteen new specialties, each in its own template; the templates offered for any specialty", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/masters/specialties");
  await pageShown(page);
  for (const c of CASES) {
    const row = specialtyRow(page, c.specialty);
    await expect(row, c.specialty).toHaveCount(1);
    // Put back on its own template (and active) when another spec moved it; the seed has it so.
    const text = await row.innerText();
    if (!text.includes(c.template) || /Inactive/.test(text)) {
      await row.getByRole("link", { name: `Edit ${c.specialty}`, exact: true }).click();
      await page.waitForURL(/\/masters\/specialties\?edit=\d+(?:#edit-form)?$/);
      const form = panel(page, `Edit ${c.specialty}`).locator("form");
      await form.getByLabel("Note template").selectOption({ label: c.template });
      await form.getByLabel("Status").selectOption("active");
      await form.getByRole("button", { name: "Save Changes" }).click();
      await page.waitForURL(/\/masters\/specialties$/);
      await pageShown(page);
    }
    await expect(specialtyRow(page, c.specialty)).toContainText(c.template);
    await expect(specialtyRow(page, c.specialty)).toContainText("Active");
    if (c.surgery) await expect(specialtyRow(page, c.specialty)).toContainText("Performs surgery");
    else await expect(specialtyRow(page, c.specialty).getByText("Performs surgery")).toHaveCount(0);
  }
  const options = await panel(page, "Add Specialty").locator("form").getByLabel("Note template").locator("option").allTextContents();
  for (const c of CASES) expect(options, c.template).toContain(c.template);
});

async function newPatient(page: Page, p: (typeof CASES)[number]["patient"], i: number) {
  return await registerPatient(page, {
    name: p.name,
    age: p.age,
    sex: p.sex,
    phone: `8${String(i).padStart(2, "0")}${RUN}`.slice(0, 10),
    address: `${21 + i}, 2nd Main, Basavanagudi, Bengaluru 560004`,
  });
}

for (const [i, c] of CASES.entries()) {
  test(`${c.specialty}: its own doctor's note, sections in order, a draft kept over a reload, a refusal, signed, quoted on the prescription`, async ({ page }) => {
    await signInAs(page, "front_desk");
    const p = await newPatient(page, c.patient, i);
    await bookWalkIn(page, p.id, c.specialty, c.consultant);

    // The specialty's own consultant signs in (MORE_LOGINS links the login to the consultant).
    await signInAsLogin(page, c.consultant, "doctor");
    const encounterId = await openConsultation(page, p.uhid, c.specialty);
    await expect(panel(page, c.template)).toBeVisible();
    const form = noteForm(page);
    await expect(form.locator('input[name="templateKey"]')).toHaveValue(c.key);
    await expectNoteStartsEmpty(form);

    // The template's sections, in its order (any specialty fields the Masters add come after them).
    // textContent, not innerText: the titles are drawn upper-case by CSS.
    const sections = getTemplate(c.key).sections.map((s) => s.title);
    const headings = (await form.getByRole("heading", { level: 3 }).allTextContents()).map((t) => t.trim());
    expect(headings.slice(0, sections.length), `${c.specialty}: the template's sections in order`).toEqual(sections);
    for (const label of c.fields) await expect(noteField(form, label), `${c.specialty}: ${label}`).toHaveCount(1);

    // Fill a few fields. The draft is kept on every keystroke once the screen is live:
    // filled again until it is, so a fill before hydration cannot be lost.
    const typed: Entry[] = [{ label: "Chief Complaint", value: c.complaint }, ...c.typed, { label: "Provisional Diagnosis", value: c.diagnosis }, { label: "Plan of Management", value: c.plan }];
    await expect(async () => {
      for (const e of typed) await noteField(form, e.label).fill(e.value);
      for (const e of c.chosen) await noteField(form, e.label).selectOption(e.value);
      const kept = await keptDraft(page);
      expect(kept?.f_chief_complaint, "the draft is kept").toBe(c.complaint);
      expect(kept?.f_plan, "the draft is kept").toBe(c.plan);
    }).toPass({ timeout: 20_000 });

    // Reloaded, the unsigned draft is put back as typed.
    await page.reload();
    await expect(page.getByRole("status").filter({ hasText: /Your unsaved draft from .+ has been put back./ })).toBeVisible();
    const back = noteForm(page);
    for (const e of [...typed, ...c.chosen]) await expect(noteField(back, e.label), `${c.specialty}: ${e.label} after a reload`).toHaveValue(e.value);

    if (c.bad) {
      await noteField(back, c.bad.label).fill(c.bad.value);
      await back.evaluate((f) => ((f as HTMLFormElement).noValidate = true));
      await page.getByRole("button", { name: /Sign & Save Note/ }).click();
      await expect(page.getByText(c.bad.error)).toBeVisible();
      await expect(page.getByText(/^Signed by /)).toHaveCount(0);
      // The form keeps what was typed; the value is corrected and the note signed.
      const kept = noteForm(page);
      await expect(noteField(kept, "Chief Complaint")).toHaveValue(c.complaint);
      const good = c.typed.find((e) => e.label === c.bad!.label)?.value ?? "";
      await noteField(kept, c.bad.label).fill(good);
    }
    await signNote(page, c.consultant);

    // The signed note shows what was typed and chosen.
    const signed = panel(page, c.template);
    for (const e of [...typed, ...c.chosen]) await expect(signed, `${c.specialty}: ${e.label} on the signed note`).toContainText(e.value);

    await page.goto(`/print/prescription/${encounterId}`);
    await expect(page.getByText(c.diagnosis)).toBeVisible();
    await expect(page.getByText(c.plan)).toBeVisible();
  });
}
