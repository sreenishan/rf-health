import { expect, type Locator, type Page } from "@playwright/test";
import { landingFor, type Role } from "../../src/lib/access";
import { ROLE_LABEL } from "../../src/lib/role-labels";
import { pageShown, panel, profileButtons, rx } from "./ui";

/**
 * Steps of the out-patient journey, shared by specs that walk it for more than
 * one specialty: sign in as a role, register a patient with consent, bring
 * them to a visit, write and sign the consultation note, and raise orders from
 * the consultation screen.
 *
 * Every helper drives the screens the way staff do (no SQL, no API calls) and
 * waits on a URL or on content that only exists once the write has landed.
 */

/* ── Run-unique values and dates ─────────────────────────────────────────── */

/** Eight digits that change every run: the tail of each new patient's mobile number. */
export const RUN = String(Date.now()).slice(-8);

const pad = (n: number) => String(n).padStart(2, "0");

/** A local calendar date as the date inputs and `?date=` parameters take it. */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function daysFromNow(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
}

/* ── Sign-in ─────────────────────────────────────────────────────────────── */

/** The one-click profile buttons for a role: "<name>, <role label>", in that role chip's dropdown (opened here). */
async function profileCard(page: Page, role: Role): Promise<Locator> {
  return (await profileButtons(page, new RegExp(`, ${rx(ROLE_LABEL[role])}$`))).first();
}

/**
 * Sign in as the role's demo login, from /login, and wait for the role's own
 * landing screen. Signing in again replaces the session of the whole browser
 * context, so a second tab of the same context is signed in as this role too.
 * Several logins share a role; the first listed (the role's original login,
 * oldest first) is the one taken.
 */
export async function signInAs(page: Page, role: Role): Promise<void> {
  await page.goto("/login");
  await (await profileCard(page, role)).click();
  const landing = landingFor(role);
  await page.waitForURL((url) => url.pathname === landing);
}

/** The name of the role's demo login, read off its sign-in button. */
export async function loginName(page: Page, role: Role): Promise<string> {
  await page.goto("/login");
  const label = (await (await profileCard(page, role)).getAttribute("aria-label")) ?? "";
  const name = label.replace(new RegExp(`, ${rx(ROLE_LABEL[role])}$`), "").trim();
  expect(name, `the ${ROLE_LABEL[role]} login's name on its sign-in button`).not.toBe("");
  return name;
}

/* ── Registration ────────────────────────────────────────────────────────── */

export type NewPatient = {
  name: string;
  age: string;
  sex: "Male" | "Female";
  /** Unique per run (build it from RUN), so the duplicate warning does not fire. */
  phone: string;
  address: string;
};

export type Registered = { id: string; uhid: string; name: string };

const CONSENT = /I confirm that the patient has provided consent to create and maintain their patient account/;

/**
 * Register a new patient as the front desk, with the consent box ticked, and
 * check the record shows the consent. A duplicate warning (same name and
 * mobile, from an earlier run in the same millisecond tail) is answered by
 * registering a new patient, which is what this journey means.
 */
export async function registerPatient(page: Page, p: NewPatient): Promise<Registered> {
  await page.goto("/patients/new");
  const form = page.locator('form:has(input[name="consent"])');
  await form.locator('input[name="name"]').fill(p.name);
  await form.locator('input[name="age"]').fill(p.age);
  await form.locator('select[name="sex"]').selectOption({ label: p.sex });
  await form.locator('input[name="phone"]').fill(p.phone);
  await form.locator('textarea[name="address"]').fill(p.address);
  const consent = form.getByRole("checkbox", { name: CONSENT });
  await expect(consent, "the consent box starts unticked").not.toBeChecked();
  await consent.check();
  await page.getByRole("button", { name: "Register Patient" }).click();
  await page.waitForURL(/\/patients\/(\d+$|new\?duplicate=\d+)/);
  if (page.url().includes("duplicate=")) {
    await page.getByRole("button", { name: "Register as a new patient" }).click();
    await page.waitForURL(/\/patients\/\d+$/);
  }
  const id = page.url().match(/\/patients\/(\d+)$/)?.[1] ?? "";
  expect(id, "the new patient's record").not.toBe("");
  await expect(page.getByRole("heading", { name: p.name })).toBeVisible();
  const uhid = (await page.getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
  expect(uhid).toMatch(/^RFH\/\d{4}\/\d{5}$/);
  await expect(page.locator("[data-consent-status]")).toContainText("Consent recorded:");
  return { id, uhid, name: p.name };
}

/* ── Visits ──────────────────────────────────────────────────────────────── */

export type Booked = { consultantId: string; consultantName: string };

/**
 * Book a walk-in OPD visit in `department` as the front desk, with the named
 * consultant or the department's first one offered. Meant for a patient with
 * no other visit open today: it expects the booking to go straight through,
 * and fails (rather than confirming anything) if the desk is asked to confirm
 * a second visit or is refused one. `payer`: the payer the visit is billed to,
 * by name ("Arogya TPA Services"); the form's own default when not given.
 */
export async function bookWalkIn(
  page: Page,
  patientId: string,
  department: string,
  consultantName?: string,
  payer?: string
): Promise<Booked> {
  await page.goto(`/patients/${patientId}/book-opd?department=${encodeURIComponent(department)}`);
  await expect(page.getByRole("link", { name: department, exact: true })).toHaveAttribute("aria-current", "true");
  const offered = page.getByRole("row").filter({ has: page.locator('input[name="consultantId"]:not([disabled])') });
  const row = (consultantName ? offered.filter({ hasText: consultantName }) : offered).first();
  await row.getByRole("radio").check();
  const consultantId = await row.locator('input[name="consultantId"]').inputValue();
  const name = (await row.locator("label").first().innerText()).split("\n")[0].trim();
  expect(name, "the chosen consultant's name").not.toBe("");
  if (payer) {
    const select = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Book OPD Visit" }) })
      .locator('select[name="payerId"]');
    const value = await select.locator("option").filter({ hasText: payer }).first().getAttribute("value");
    expect(value, `${payer} among the payers`).toBeTruthy();
    await select.selectOption(value!);
  }
  await page.getByRole("button", { name: "Book OPD Visit" }).click();
  await page.waitForURL(
    (url) =>
      url.pathname === "/opd" ||
      url.searchParams.has("confirmSecond") ||
      url.searchParams.has("openVisit") ||
      url.searchParams.has("appointment")
  );
  expect(new URL(page.url()).pathname, "the patient's only visit today is booked without a second-visit question").toBe(
    "/opd"
  );
  return { consultantId, consultantName: name };
}

/**
 * Book `patientId` with `consultantId` on `date` in the day's latest free slot
 * (the latest, so a slot due in a minute cannot pass while the form is sent).
 * The new appointment's id, or "" when the day has no free slot left.
 */
export async function bookLatestFreeSlot(
  page: Page,
  date: string,
  consultantId: string,
  patientId: string,
  reason: string
): Promise<string> {
  await page.goto(`/appointments/new?date=${date}&consultantId=${consultantId}&patientId=${patientId}`);
  // The slots, not the loading skeleton: a count read on the skeleton is 0.
  await pageShown(page);
  const free = page.locator('input[name="slot"]:not([disabled])');
  if ((await free.count()) === 0) return "";
  await free.last().locator("xpath=..").click();
  await page.locator('input[name="reason"]').fill(reason);
  await page.getByRole("button", { name: "Book Slot" }).click();
  await page.waitForURL(/\/appointments\?.*booked=\d+/);
  const id = new URL(page.url()).searchParams.get("booked") ?? "";
  expect(id, "the new appointment").not.toBe("");
  return id;
}

/**
 * An appointment's arrival "Billed to" opens on "Choose a payer…": nothing is
 * chosen for the clerk (UI-B2-PREFILL). Choose the self-paying payer, the one
 * the arrival used to pre-select, in `scope` (the appointment page, or one
 * arrival form on Book OPD Visit).
 */
export async function chooseArrivalPayer(scope: Page | Locator): Promise<void> {
  const select = scope.locator('select[name="payerId"]').first();
  const value = await select.locator("option").filter({ hasText: /patient pays in full/ }).first().getAttribute("value");
  expect(value, "a self-paying payer among the payers").toBeTruthy();
  await select.selectOption(value!);
}

/* ── Consultation ────────────────────────────────────────────────────────── */

/**
 * From the doctor's queue, open the consultation of the patient's visit in
 * `department` (the patient has exactly one there today). Returns the
 * encounter id.
 */
export async function openConsultation(page: Page, uhid: string, department: string): Promise<string> {
  await page.goto("/doctor");
  const row = page.getByRole("row").filter({ hasText: uhid }).filter({ hasText: department });
  await expect(row, `one ${department} visit for ${uhid} in the doctor's queue`).toHaveCount(1);
  await row.getByRole("button", { name: "Open Consultation" }).click();
  await page.waitForURL(/\/doctor\/consult\/\d+$/);
  return page.url().match(/\/doctor\/consult\/(\d+)$/)![1];
}

/** The consultation note form: the one form carrying its template key. */
export function noteForm(page: Page): Locator {
  return page.locator('form:has(input[name="templateKey"])');
}

/**
 * Owner decision: a new note starts empty. Every clinical control on it (the
 * template's and the specialty's own, all posted as `f_<key>`) has no value
 * and nothing chosen.
 */
export async function expectNoteStartsEmpty(form: Locator): Promise<void> {
  const controls = await form
    .locator('input[name^="f_"], textarea[name^="f_"], select[name^="f_"]')
    .evaluateAll((els) =>
      els.map((el) => {
        const c = el as HTMLInputElement;
        return { name: c.name, type: c.type, value: c.value, checked: c.checked };
      })
    );
  expect(controls.length, "the note has clinical fields").toBeGreaterThan(0);
  for (const c of controls) {
    if (c.type === "hidden") continue;
    if (c.type === "radio" || c.type === "checkbox") expect(c.checked, `${c.name} starts unchosen`).toBe(false);
    else expect(c.value, `${c.name} starts empty`).toBe("");
  }
}

/**
 * Owner decision: "Normal" puts the normal findings in only when clicked. When
 * the note offers a Normal button, its field is still empty, and one click
 * fills it with exactly the findings the button names. Returns the field's
 * label, or null when the note offers no Normal button.
 */
export async function expectNormalOnlyOnClick(form: Locator): Promise<string | null> {
  const buttons = form.getByRole("button", { name: /^Insert normal findings for / });
  if ((await buttons.count()) === 0) return null;
  const button = buttons.first();
  const label = ((await button.getAttribute("aria-label")) ?? "").replace(/^Insert normal findings for /, "");
  const findings = (await button.getAttribute("title")) ?? "";
  expect(label, "the Normal button names its field").not.toBe("");
  expect(findings, "the Normal button carries the findings it inserts").not.toBe("");
  // By role: getByLabel would also match the button, whose name contains the label.
  // A required field's label also says so to screen readers.
  const box = form.getByRole("textbox", { name: new RegExp(`^${rx(label)}( \\(required\\))?$`) });
  await expect(box, `${label} is empty until Normal is clicked`).toHaveValue("");
  await button.click();
  await expect(box).toHaveValue(findings);
  return label;
}

/** Sign the open note; the signed note names its signer. */
export async function signNote(page: Page, signer: string): Promise<void> {
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  const signed = page.getByText(/^Signed by /);
  await expect(signed).toBeVisible();
  await expect(signed).toHaveText(new RegExp(`^Signed by ${rx(signer)}( · Reg\\. No\\. \\S+)?`));
}

/* ── Order pad ───────────────────────────────────────────────────────────── */

export type Drug = { name: string; dose: string; frequency: string; duration: string; quantity: string };

/**
 * Prescribe one drug from the consultation's Prescription pad: chosen from the
 * drug master when `d.name` is one of its items as the pad labels them
 * ("Tab. Metformin 500mg"), else written under "Not stocked here". When the pad
 * asks to confirm a second line of a drug already prescribed, it is confirmed.
 * `padTitle`: the pad's panel title (the inpatient chart's is "Prescriptions").
 */
export async function prescribe(page: Page, d: Drug, padTitle: RegExp = /^Prescription$/): Promise<void> {
  const pad = panel(page, padTitle);
  const lines = panel(page, padTitle).getByRole("listitem").filter({ hasText: d.name });
  const before = await lines.count();
  await chooseDrug(pad, d.name);
  await pad.getByRole("combobox", { name: "Dose", exact: true }).selectOption(d.dose);
  await pad.getByRole("combobox", { name: "Frequency", exact: true }).selectOption(d.frequency);
  await pad.getByRole("combobox", { name: "Duration", exact: true }).selectOption(d.duration);
  await pad.getByRole("spinbutton", { name: /^Quantity/ }).fill(d.quantity);
  const again = pad.getByRole("checkbox", { name: "Add it again as a second line" });
  if ((await again.count()) > 0) await again.check();
  await pad.getByRole("button", { name: "Add to pad" }).click();
  await expect(page.getByText("Added to the prescription.", { exact: true }).first()).toBeVisible();
  // One line more of it, whether or not it was already on the pad; the newest is last.
  await expect(lines).toHaveCount(before + 1);
  await expect(lines.last()).toContainText(d.frequency);
}

/**
 * On a Prescription pad, choose the drug: the drug-master item labelled `name`
 * if the pad lists one, else "Not stocked here" with `name` written in. Returns
 * whether it was a stocked item.
 */
export async function chooseDrug(pad: Locator, name: string): Promise<boolean> {
  const select = pad.getByRole("combobox", { name: "Drug", exact: true });
  const labels = (await select.locator("option").allTextContents()).map((t) => t.trim());
  if (labels.includes(name)) {
    await select.selectOption({ label: name });
    return true;
  }
  await select.selectOption("not-stocked");
  await pad.getByRole("textbox", { name: "Drug not stocked here", exact: true }).fill(name);
  return false;
}

export type InvestigationKind = "lab" | "imaging";

/**
 * Raise one investigation from the consultation's Investigations pad: the
 * first laboratory test (or imaging study) on the service master matching
 * `prefer`, else the first of its kind. Returns the name as ordered.
 */
export async function orderInvestigation(
  page: Page,
  kind: InvestigationKind,
  prefer: RegExp | null,
  history?: string
): Promise<string> {
  const pad = panel(page, /^Investigations$/);
  const select = pad.getByRole("combobox", { name: "Investigation", exact: true });
  const group = kind === "lab" ? 'optgroup[label="Laboratory"] option' : 'optgroup[label^="Imaging"] option';
  const options = await select
    .locator(group)
    .evaluateAll((els) => els.map((o) => ({ value: (o as HTMLOptionElement).value, text: o.textContent ?? "" })));
  expect(options.length, `${kind === "lab" ? "a laboratory test" : "an imaging study"} on the service master`).toBeGreaterThan(0);
  const chosen = (prefer && options.find((o) => prefer.test(o.text))) || options[0];
  const name = chosen.text.replace(/\s*·\s*₹[\d,]+\s*$/, "").trim();
  await select.selectOption(chosen.value);
  if (history) await pad.getByRole("textbox", { name: "Clinical history for imaging" }).fill(history);
  await pad.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    page
      .getByText(
        kind === "imaging" ? "Imaging study ordered. It is on the Radiology worklist." : "Investigation ordered.",
        { exact: true }
      )
      .first()
  ).toBeVisible();
  const line = panel(page, /^Investigations$/).getByRole("listitem").filter({ hasText: name });
  await expect(line).toHaveCount(1);
  // Each line says where it went: the laboratory, or an imaging modality and its Radiology stage.
  if (kind === "lab") await expect(line).toContainText("Laboratory");
  else await expect(line).not.toContainText("Laboratory");
  return name;
}

/** Recommend a follow-up from the consultation. Returns the follow-up's id. */
export async function recordFollowUp(page: Page, dueInDays: "7" | "14" | "30", instructions: string): Promise<string> {
  const pad = panel(page, /^Follow-up$/);
  await pad.getByLabel("Due in").selectOption(dueInDays);
  await pad.getByLabel("Instructions").fill(instructions);
  await pad.getByRole("button", { name: "Record Follow-up" }).click();
  await expect(page.getByText(/^Follow-up recorded, due /).first()).toBeVisible();
  const recorded = panel(page, /^Follow-up$/);
  await expect(recorded).toContainText(instructions);
  await expect(recorded).toContainText("Recommended");
  const href = (await recorded.getByRole("link", { name: "Open follow-up" }).getAttribute("href")) ?? "";
  const id = href.match(/\/follow-ups\/(\d+)/)?.[1] ?? "";
  expect(id, "a link to the new follow-up").not.toBe("");
  return id;
}

/* ── The patient record ──────────────────────────────────────────────────── */

export type OnRecord = {
  department: string;
  consultantName: string;
  drug: string;
  investigation: { kind: InvestigationKind; name: string };
  followUpInstructions: string;
};

/**
 * The visit, the drug, the investigation and the follow-up, each on its own
 * tab of the patient's record, under the visit's specialty and consultant.
 */
export async function expectOnPatientRecord(page: Page, patientId: string, r: OnRecord): Promise<void> {
  await page.goto(`/patients/${patientId}?tab=visits`);
  const visit = panel(page, "All Visits").getByRole("row").filter({ hasText: r.department });
  await expect(visit.first()).toContainText(r.consultantName);

  await page.goto(`/patients/${patientId}?tab=prescriptions`);
  const drug = panel(page, /^Prescriptions$/).getByRole("row").filter({ hasText: r.drug });
  await expect(drug).toHaveCount(1);
  await expect(drug).toContainText(`${r.department} · ${r.consultantName}`);

  await page.goto(`/patients/${patientId}?tab=investigations`);
  const where = r.investigation.kind === "lab" ? /^Laboratory$/ : /^Imaging$/;
  const elsewhere = r.investigation.kind === "lab" ? /^Imaging$/ : /^Laboratory$/;
  await expect(panel(page, where).getByRole("row").filter({ hasText: r.investigation.name })).toHaveCount(1);
  await expect(panel(page, elsewhere).getByRole("row").filter({ hasText: r.investigation.name })).toHaveCount(0);

  await page.goto(`/patients/${patientId}?tab=follow-ups`);
  const fu = panel(page, /^Follow-ups$/).getByRole("row").filter({ hasText: r.followUpInstructions });
  await expect(fu).toHaveCount(1);
  await expect(fu).toContainText(r.consultantName);
}
