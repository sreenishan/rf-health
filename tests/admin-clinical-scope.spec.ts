import { expect, test, type APIResponse, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { ADMIN_REFUSED, type ActionName } from "../src/lib/action-roles";
import { REVERSAL_REASONS, VOID_REASONS } from "../src/lib/constants";
import { REFUSAL_REPEAT_MS } from "../src/lib/security-events";
import {
  RUN,
  bookWalkIn,
  chooseDrug,
  noteForm,
  openConsultation,
  orderInvestigation,
  prescribe,
  registerPatient,
  signInAs,
  type Registered,
} from "./support/journey";
import { fillRemainingRequired, pageShown, panel, rowFor } from "./support/ui";

/**
 * D-09, option B (owner decision of 19 and 21 Oct 2026, P0-15): clinical
 * records are authored by clinical roles only, and a final bill is voided and
 * reversed by the billing desk only. The administrator reads clinical screens.
 *
 * For one action of each area (vitals, notes, orders, prescriptions, the
 * laboratory, radiology, the pharmacy, surgery, casualty, MRD, the bill void
 * and the reversal): the clinical role fills its own form; that form, sent
 * from the administrator's session as a browser without script sends it (its
 * one-time token and every field it needs), is refused by the server ("Your
 * role does not allow that action."), and the clinical role then finds nothing
 * written. On the same screens the administrator is offered none of those
 * forms, is told the screen is read-only, and does not open Plan Surgery or the
 * casualty intake at all. Each refusal is one security event naming the action
 * (GAP-090).
 *
 * WRITES DATA (run on a disposable copy): two patients, an OPD visit with a
 * lab test, an imaging study and two prescription lines; a bill voided and
 * issued again as a revision; the refusal events. It ends a full repeat window
 * (REFUSAL_REPEAT_MS) after its last refused post, so a spec straight after it
 * that counts the administrator's refusal events (the access matrix) never
 * finds them folded into these.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(10 * 60_000);

const ROLE_REFUSAL = "Your role does not allow that action.";
const DEPARTMENT = "General Medicine";
const HISTORY = `Breathlessness on exertion for a week, rule out effusion (${RUN})`;
const CETIRIZINE = { name: "Tab. Cetirizine 10mg", dose: "1 tab", frequency: "0-0-1", duration: "5 days", quantity: "5" };
/** Not on the drug master: the pharmacy chooses its stock item (mapPrescriptionDrug). */
const NOT_STOCKED = { name: `Syp. Ambroxol 15mg/5ml (${RUN.slice(-4)})`, dose: "5 ml", frequency: "1-1-1", duration: "5 days", quantity: "1" };

type Fields = Record<string, string>;

/** The fields a form sends, as the browser builds them: hidden ids, the one-time token and the action's id. */
async function fieldsOf(form: Locator): Promise<Fields> {
  await expect(form, "the form to send").toHaveCount(1);
  return form.evaluate((f) => {
    const out: Record<string, string> = {};
    new FormData(f as HTMLFormElement).forEach((v, k) => {
      if (typeof v === "string") out[k] = v;
    });
    return out;
  });
}

/** The flash message a response sets, decoded; "" when none. */
function flashOf(res: APIResponse): string {
  for (const h of res.headersArray()) {
    if (h.name.toLowerCase() !== "set-cookie") continue;
    const m = /^rf_flash=([^;]*)/.exec(h.value);
    if (!m?.[1]) continue;
    let v = m[1];
    for (let i = 0; i < 4 && v.startsWith("%"); i++) v = decodeURIComponent(v);
    try {
      return (JSON.parse(v) as { message: string }).message ?? "";
    } catch {
      return v;
    }
  }
  return "";
}

let admin: BrowserContext;
let adminPage: Page;
let staffContext: BrowserContext;
let staff: Page;
let adminId = "";
let refusalsBefore = 0;
/** The actions sent from the administrator's session, in order. */
const sent: string[] = [];
let lastSent = 0;
let patientA: Registered;
let patientB: Registered;
let encounterA = "";

/**
 * Send a clinical role's form from the administrator's session, to the screen
 * it was drawn on, and expect the role check's refusal.
 */
async function refusedForAdmin(action: ActionName, path: string, fields: Fields): Promise<void> {
  // A form rendered by a client-side navigation carries no action id (React adds
  // it to server-rendered forms only, for posts without script): read forms off
  // a page loaded whole.
  expect(Object.keys(fields).some((k) => k.startsWith("$ACTION_ID_")), `${action}: the form carries its action id`).toBe(true);
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const res = await admin.request.post(path, {
    multipart: fields,
    headers: { Origin: origin },
    maxRedirects: 0,
    failOnStatusCode: false,
  });
  const answer = { status: res.status(), flash: flashOf(res) };
  await res.dispose();
  await admin.clearCookies({ name: "rf_flash" });
  sent.push(action);
  lastSent = Date.now();
  expect(answer, `${action} sent by the administrator`).toEqual({ status: 303, flash: ROLE_REFUSAL });
}

/** How many refused screens and actions the Audit Log holds for the administrator. */
async function adminRefusals(): Promise<number> {
  await adminPage.goto(`/audit?view=security&type=access_refused&user=${adminId}`);
  await pageShown(adminPage);
  return Number(await adminPage.locator("[data-security-event-total]").getAttribute("data-security-event-total"));
}

/** The administrator on a screen: it renders, with the read-only notice when `notice`. */
async function adminSees(path: string, notice = true): Promise<Page> {
  await adminPage.goto(path);
  await pageShown(adminPage);
  if (notice) await expect(adminPage.locator("[data-read-only-notice]"), `${path} says it is read-only`).toBeVisible();
  return adminPage;
}

test.beforeAll(async ({ browser }) => {
  const baseURL = test.info().project.use.baseURL;
  admin = await browser.newContext({ baseURL });
  adminPage = await admin.newPage();
  await signInAs(adminPage, "admin");
  await adminPage.goto("/masters/users");
  adminId = (await adminPage.locator('tr[data-username="admin"]').getAttribute("data-user-id")) ?? "";
  expect(adminId, "the administrator's login on the Users master").not.toBe("");
  refusalsBefore = await adminRefusals();
  staffContext = await browser.newContext({ baseURL });
  staff = await staffContext.newPage();
});

test.afterAll(async () => {
  test.setTimeout(3 * 60_000);
  const wait = lastSent + REFUSAL_REPEAT_MS + 1_000 - Date.now();
  if (lastSent > 0 && wait > 0) await new Promise((r) => setTimeout(r, wait));
  await admin?.close();
  await staffContext?.close();
});

test("vitals: the nurse's form sent by the administrator is refused and records nothing; the administrator reads the visit", async () => {
  await signInAs(staff, "front_desk");
  patientA = await registerPatient(staff, {
    name: `Jayalakshmi Venkatraman ${RUN.slice(-4)}`,
    age: "58",
    sex: "Female",
    phone: `97${RUN}`,
    address: "No. 21, Thiruvalluvar Street, Adyar, Chennai 600020",
  });
  patientB = await registerPatient(staff, {
    name: `Ramalingam Sethuraman ${RUN.slice(-4)}`,
    age: "66",
    sex: "Male",
    phone: `96${RUN}`,
    address: "No. 4, Gandhi Road, Velachery, Chennai 600042",
  });
  await bookWalkIn(staff, patientA.id, DEPARTMENT);

  await signInAs(staff, "nurse");
  await staff.goto("/nurse");
  await pageShown(staff);
  const href = (await rowFor(staff, patientA.uhid).getByRole("link", { name: "Record Vitals" }).getAttribute("href")) ?? "";
  encounterA = href.match(/^\/nurse\/vitals\/(\d+)$/)?.[1] ?? "";
  expect(encounterA, "the visit's vitals screen").not.toBe("");
  await staff.goto(href);
  await pageShown(staff);
  const form = staff.locator('form:has(input[name="bp"])');
  await form.locator('input[name="bp"]').fill("128/84");
  await form.locator('input[name="pulse"]').fill("86");
  await refusedForAdmin("recordOpdVitals", href, await fieldsOf(form));

  await staff.reload();
  await pageShown(staff);
  await expect(staff.getByText("Last reading this visit"), "no reading recorded").toHaveCount(0);
  await expect(staff.locator('form:has(input[name="bp"])')).toHaveCount(1);

  const page = await adminSees(href);
  await expect(page.locator('input[name="bp"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save Vitals" })).toHaveCount(0);
  await adminSees("/nurse", false);
  const row = rowFor(adminPage, patientA.uhid);
  await expect(row.getByRole("link", { name: "Record Vitals" })).toHaveCount(0);
  await expect(row.getByRole("link", { name: "View Vitals" })).toHaveAttribute("href", href);
});

test("notes, orders and prescriptions: the doctor's forms sent by the administrator are refused and write nothing; none is offered to it", async () => {
  await signInAs(staff, "doctor");
  expect(await openConsultation(staff, patientA.uhid, DEPARTMENT)).toBe(encounterA);
  const consult = `/doctor/consult/${encounterA}`;
  // The screen loaded whole, so its forms carry their action ids.
  await staff.goto(consult);
  await pageShown(staff);

  // The consultation note, signed.
  const note = noteForm(staff);
  await fillRemainingRequired(note, `Exertional breathlessness, no chest pain (${RUN}).`);
  await refusedForAdmin("saveConsultationNote", consult, { ...(await fieldsOf(note)), intent: "sign" });

  // A laboratory test on the order pad.
  const investigations = () => panel(staff, /^Investigations$/);
  const ordered = await investigations().getByRole("listitem").count();
  const orderForm = staff.locator('form:has(select[name="serviceId"])');
  const firstLab = await orderForm.locator('optgroup[label="Laboratory"] option').first().getAttribute("value");
  await orderForm.locator('select[name="serviceId"]').selectOption(firstLab!);
  await refusedForAdmin("addLabOrder", consult, await fieldsOf(orderForm));

  // A drug on the prescription pad.
  const pad = () => panel(staff, /^Prescription$/);
  const lines = await pad().getByRole("listitem").count();
  await chooseDrug(pad(), CETIRIZINE.name);
  await pad().getByRole("combobox", { name: "Dose", exact: true }).selectOption(CETIRIZINE.dose);
  await pad().getByRole("combobox", { name: "Frequency", exact: true }).selectOption(CETIRIZINE.frequency);
  await pad().getByRole("combobox", { name: "Duration", exact: true }).selectOption(CETIRIZINE.duration);
  await pad().getByRole("spinbutton", { name: /^Quantity/ }).fill(CETIRIZINE.quantity);
  await refusedForAdmin("addPrescription", consult, await fieldsOf(pad().locator("form")));

  // Nothing written: the note is unsigned, the pads are as they were.
  await staff.goto(consult);
  await pageShown(staff);
  await expect(staff.getByText(/^Signed by /)).toHaveCount(0);
  await expect(noteForm(staff)).toHaveCount(1);
  await expect(investigations().getByRole("listitem")).toHaveCount(ordered);
  await expect(pad().getByRole("listitem")).toHaveCount(lines);

  // The doctor's own orders, for the laboratory, radiology and the pharmacy below.
  await orderInvestigation(staff, "lab", null);
  await orderInvestigation(staff, "imaging", /^X-Ray Chest/, HISTORY);
  await prescribe(staff, CETIRIZINE);
  await prescribe(staff, NOT_STOCKED);

  // The administrator reads the consultation: no note form, no order or prescription pad.
  const page = await adminSees(consult);
  await expect(noteForm(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Sign & Save Note/ })).toHaveCount(0);
  await expect(page.locator('select[name="serviceId"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add to pad" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Advise Admission/ })).toHaveCount(0);
  await expect(panel(page, /^Prescription$/).getByRole("listitem")).toHaveCount(lines + 2);
  await adminSees("/doctor", false);
  const row = rowFor(adminPage, patientA.uhid);
  await expect(row.getByRole("button", { name: "Open Consultation" })).toHaveCount(0);
  await expect(row.getByRole("link", { name: "View Visit" })).toHaveAttribute("href", consult);
});

test("laboratory and radiology: the collection and the study sent by the administrator are refused; neither form is offered to it", async () => {
  await signInAs(staff, "lab");
  await staff.goto("/lab");
  await pageShown(staff);
  const sample = rowFor(staff, patientA.uhid).locator("form:has(input[name='labOrderId'])");
  await refusedForAdmin("collectSample", "/lab", await fieldsOf(sample));
  await staff.reload();
  await pageShown(staff);
  await expect(rowFor(staff, patientA.uhid).locator("form:has(input[name='labOrderId'])"), "still awaiting collection").toHaveCount(1);
  await adminSees("/lab");
  await expect(rowFor(adminPage, patientA.uhid)).toHaveCount(1);
  await expect(adminPage.getByRole("button", { name: "Collect" })).toHaveCount(0);

  await signInAs(staff, "radiology");
  await staff.goto("/radiology");
  await pageShown(staff);
  const study = () => staff.getByRole("row").filter({ hasText: HISTORY });
  await refusedForAdmin("markStudyPerformed", "/radiology", await fieldsOf(study().locator("form")));
  await staff.reload();
  await pageShown(staff);
  await expect(study().getByRole("button", { name: "Mark Performed" }), "still to perform").toHaveCount(1);
  await adminSees("/radiology");
  await expect(adminPage.getByRole("row").filter({ hasText: HISTORY })).toHaveCount(1);
  await expect(adminPage.getByRole("button", { name: "Mark Performed" })).toHaveCount(0);
  await expect(adminPage.getByRole("button", { name: "Raise Order" })).toHaveCount(0);
});

test("pharmacy: the issue and the stock item sent by the administrator are refused; neither is offered to it", async () => {
  await signInAs(staff, "pharmacy");
  const sheet = `/pharmacy/${encounterA}`;
  await staff.goto(sheet);
  await pageShown(staff);
  const issued = async () => (await panel(staff, /^Issued$/).innerText()).trim();
  const before = await issued();

  // The line written outside the drug master: its stock item, chosen.
  const line = () => staff.getByRole("row").filter({ hasText: NOT_STOCKED.name });
  const map = line().locator("form").filter({ has: staff.getByRole("button", { name: "Use this item" }) });
  const item = await map.locator('select[name="drugId"] option:not([disabled])').first().getAttribute("value");
  await map.locator('select[name="drugId"]').selectOption(item!);
  await refusedForAdmin("mapPrescriptionDrug", sheet, await fieldsOf(map));

  // The stocked line: issued from its suggested batch, when there is stock.
  const issue = staff.getByRole("row").filter({ hasText: CETIRIZINE.name }).locator("form").filter({ has: staff.getByRole("button", { name: "Issue", exact: true }) });
  if ((await issue.count()) > 0) await refusedForAdmin("dispenseLine", sheet, await fieldsOf(issue));
  else test.info().annotations.push({ type: "note", description: `${CETIRIZINE.name} is out of stock: no issue to send` });

  await staff.reload();
  await pageShown(staff);
  expect(await issued(), "nothing issued").toBe(before);
  await expect(line().getByRole("button", { name: "Use this item" }), "no stock item chosen").toHaveCount(1);

  await adminSees(sheet);
  await expect(adminPage.getByRole("button", { name: "Use this item" })).toHaveCount(0);
  await expect(adminPage.getByRole("button", { name: "Issue", exact: true })).toHaveCount(0);
});

test("surgery and casualty: planning and registering an arrival sent by the administrator are refused; neither screen opens for it", async () => {
  const procedure = `Excision of a lipoma, right shoulder (${RUN})`;
  await signInAs(staff, "doctor");
  await staff.goto(`/surgeries/new?patientId=${patientB.id}`);
  await pageShown(staff);
  const plan = staff.locator('form:has(input[name="procedureName"])');
  await plan.locator('input[name="procedureName"]').fill(procedure);
  const surgeon = plan.locator('select[name="surgeonId"]');
  if (!(await surgeon.inputValue())) {
    await surgeon.selectOption((await surgeon.locator('option:not([value=""]):not([disabled])').first().getAttribute("value"))!);
  }
  await refusedForAdmin("planSurgery", `/surgeries/new?patientId=${patientB.id}`, await fieldsOf(plan));
  await staff.goto(`/patients/${patientB.id}?tab=surgeries`);
  await expect(staff.locator("[data-patient-banner]")).toBeVisible();
  await expect(staff.locator("main"), "no case planned").not.toContainText(procedure);

  await signInAs(staff, "front_desk");
  await staff.goto(`/emergency/new?patientId=${patientB.id}`);
  await pageShown(staff);
  const intake = staff.locator('form:has(input[name="level"])');
  await intake.locator("label").filter({ hasText: "Amber: urgent" }).click();
  await intake.locator('input[name="complaint"]').fill(`Giddiness after a fall at home (${RUN})`);
  await refusedForAdmin("registerCasualtyArrival", `/emergency/new?patientId=${patientB.id}`, await fieldsOf(intake));
  await staff.goto("/emergency");
  await pageShown(staff);
  await expect(staff.locator("main"), "no arrival registered").not.toContainText(patientB.uhid);

  for (const path of [`/surgeries/new?patientId=${patientB.id}`, `/emergency/new?patientId=${patientB.id}`]) {
    await adminPage.goto(path);
    await expect(adminPage.getByRole("heading", { name: "No access to this screen" }), path).toBeVisible();
  }
  await adminSees("/surgeries", false);
  await expect(adminPage.getByRole("link", { name: "Plan Surgery" })).toHaveCount(0);
  await adminPage.goto(`/patients/${patientB.id}`);
  await expect(adminPage.locator("[data-patient-banner]")).toBeVisible();
  await expect(adminPage.getByRole("link", { name: "Plan Surgery" })).toHaveCount(0);
  await adminSees("/emergency", false);
  await expect(adminPage.getByRole("link", { name: /Register Arrival/ })).toHaveCount(0);
});

test("medical records: coding sent by the administrator is refused; the coding form is not offered to it", async () => {
  await signInAs(staff, "mrd");
  await staff.goto("/mrd");
  await pageShown(staff);
  const code = staff.getByRole("link", { name: /^Code / }).first();
  await expect(code, "an encounter on the coding worklist").toBeVisible();
  const href = (await code.getAttribute("href")) ?? "";
  await staff.goto(href);
  await pageShown(staff);
  const form = staff.locator('form:has(input[name="primaryCodeId"])');
  await form.locator('input[name="primaryCodeId"]').first().check();
  await refusedForAdmin("codeEncounter", href, await fieldsOf(form));
  await staff.reload();
  await pageShown(staff);
  await expect(staff.locator('form:has(input[name="primaryCodeId"])'), "still to be coded").toHaveCount(1);
  await expect(staff.getByRole("heading", { name: "Assigned Codes" })).toHaveCount(0);

  await adminSees(href);
  await expect(adminPage.locator('input[name="primaryCodeId"]')).toHaveCount(0);
  await expect(adminPage.getByRole("button", { name: "Save Coding" })).toHaveCount(0);
  await expect(adminPage.getByText(/^Not coded yet\./)).toBeVisible();
});

test("the bill: a void and a reversal sent by the administrator are refused; neither is offered to it", async () => {
  await signInAs(staff, "billing");
  await staff.goto("/billing/history");
  await pageShown(staff);
  const ids = [...new Set(await staff.locator('a[href^="/print/bill/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")!.split("/").pop()!)))];
  let bill = "";
  for (const id of ids) {
    await staff.goto(`/billing/${id}`);
    await pageShown(staff);
    if ((await staff.getByRole("button", { name: "Void Bill" }).count()) > 0) {
      bill = id;
      break;
    }
  }
  if (!bill) {
    // Every final bill has a claim against it: the billing desk finalises a visit ready for it.
    await staff.goto("/billing");
    await pageShown(staff);
    const open = [
      ...new Set(
        (await staff.locator('a[href^="/billing/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).filter((h) =>
          /^\/billing\/\d+$/.test(h)
        )
      ),
    ];
    for (const h of open) {
      await staff.goto(h);
      await pageShown(staff);
      if ((await staff.getByRole("button", { name: "Generate Final Bill" }).count()) === 0) continue;
      await staff.getByRole("button", { name: "Generate Final Bill" }).click();
      await staff.waitForURL(/\/print\/bill\/\d+$/);
      bill = h.split("/").pop()!;
      await staff.goto(`/billing/${bill}`);
      await pageShown(staff);
      if ((await staff.getByRole("button", { name: "Void Bill" }).count()) > 0) break;
      bill = "";
    }
  }
  expect(bill, "a final bill with no claim filed against it").not.toBe("");
  const screen = `/billing/${bill}`;
  const voidForm = staff.locator("form").filter({ has: staff.getByRole("button", { name: "Void Bill" }) });
  await voidForm.locator('select[name="reason"]').selectOption(VOID_REASONS[0]);
  await refusedForAdmin("voidBill", screen, await fieldsOf(voidForm));
  await staff.reload();
  await pageShown(staff);
  await expect(staff.getByRole("button", { name: "Void Bill" }), "the bill stands").toHaveCount(1);
  await adminSees(screen, false);
  await expect(adminPage.getByRole("button", { name: "Void Bill" })).toHaveCount(0);
  await expect(adminPage.getByText(/^A final bill is voided by the billing desk/)).toBeVisible();

  // Voided by the billing desk: a charge may now be reversed, by billing only.
  await staff.locator('select[name="reason"]').selectOption(VOID_REASONS[0]);
  await staff.getByRole("button", { name: "Void Bill" }).click();
  await expect(staff.getByText(/voided\. Correct the charges/).first()).toBeVisible();
  await staff.goto(screen);
  await pageShown(staff);
  const lines = await staff.locator("tr[data-line-id]").count();
  const reverse = staff.locator('form:has(input[name="lineId"])').first();
  await refusedForAdmin("reverseBillLine", screen, { ...(await fieldsOf(reverse)), reason: REVERSAL_REASONS[0] });
  await staff.reload();
  await pageShown(staff);
  await expect(staff.locator("tr[data-line-id]"), "no reversal entry").toHaveCount(lines);
  await expect(staff.locator("[data-reversal-hint]")).toBeVisible();
  await adminSees(screen, false);
  await expect(adminPage.locator('form:has(input[name="lineId"])')).toHaveCount(0);
  await expect(adminPage.locator("[data-reversal-hint]")).toHaveCount(0);

  // The bill issued again, as a revision.
  if ((await staff.getByRole("button", { name: "Generate Final Bill" }).count()) === 0) {
    await staff.getByRole("button", { name: /^Post All/ }).click();
  }
  await staff.getByRole("button", { name: "Generate Final Bill" }).click();
  await staff.waitForURL(new RegExp(`/print/bill/${bill}$`));
});

test("each refusal of the administrator is one security event naming the action or the screen", async () => {
  console.log(`Refused to the administrator: ${sent.join(", ")}`);
  expect(new Set(sent).size, "each action sent once").toBe(sent.length);
  for (const a of sent) expect(ADMIN_REFUSED.has(a as ActionName), `${a} is an ADMIN_REFUSED action`).toBe(true);
  // The two screens it opened above and was refused: Plan Surgery and the casualty intake.
  const screens = ["/surgeries/new", "/emergency/new"];
  expect(await adminRefusals()).toBe(refusalsBefore + sent.length + screens.length);
  // Newest first: this run's events are the first on the list.
  const rows = (await adminPage.locator("tr[data-security-event]").allInnerTexts()).slice(0, sent.length + screens.length);
  for (const a of sent) {
    const named = (r: string) => [",", ":"].some((after) => r.includes(`(Administrator) was refused the action ${a}${after}`));
    expect(rows.filter(named), a).toHaveLength(1);
  }
  for (const s of screens) {
    expect(rows.filter((r) => r.includes(`(Administrator) was refused the screen ${s}:`)), s).toHaveLength(1);
  }
});
