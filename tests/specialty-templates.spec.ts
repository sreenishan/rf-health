import { expect, test, type Locator, type Page } from "@playwright/test";
import { landingFor } from "../src/lib/access";
import { ROLE_LABEL } from "../src/lib/role-labels";
import { getTemplate } from "../src/lib/templates";
import { RUN, bookWalkIn, expectNoteStartsEmpty, noteForm, openConsultation, registerPatient, signInAs, signNote } from "./support/journey";
import { pageShown, panel, pickProfile, rx } from "./support/ui";

/**
 * The four specialty templates of 30 Nov 2026 (migration 0036), through the
 * screens, on the demo seed (which turns the four specialties on and seeds a
 * consultant, a doctor login and a consultation tariff for each):
 *
 * 1. Masters, Specialties lists Cardiology, ENT, General Surgery and
 *    Dermatology, each in its own template, ENT and General Surgery
 *    performing surgery, and offers the four templates for any specialty.
 * 2. For each: the front desk books a walk-in with the specialty's demo
 *    consultant; that consultant's own doctor login opens the consultation,
 *    which shows the specialty's note, empty, with the template's sections in
 *    order and its own fields; a few fields are filled, the screen reloaded,
 *    and the unsigned draft comes back as typed (NoteDraftKeeper); a number
 *    out of range is refused by the server with the form kept; the note signs
 *    in the consultant's name and shows the values; the printed prescription
 *    quotes its diagnosis and plan.
 *
 * Cardiology is also the specialty tests/specialty.spec.ts and
 * tests/cross-specialty.spec.ts move onto the general consultation template
 * (specialty.spec.ts does not move it back). The first test puts each of the
 * four back on its own template when it finds it elsewhere, so this file does
 * not depend on the order the specs run in.
 *
 * WRITES DATA: four patients and their visits and signed notes; may set a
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

test("Masters, Specialties: the four new specialties, each in its own template; the templates offered for any specialty", async ({ page }) => {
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
    phone: `8${String(i)}${RUN}`.slice(0, 10),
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
