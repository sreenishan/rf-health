import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import { generateFinalBill } from "./support/final-bill";
import { ALREADY_SENT, SUBMISSION_FIELD } from "../src/lib/submission-token";
import { fillRemainingRequired, pageShown, panel, rowFor, rx, startDischarge } from "./support/ui";
import { draftAndSignSummary } from "./support/a-discharge";
import { assertPasswordWritesAllowed, freshPassword } from "./support/passwords";
import { chooseReceiverAndMode } from "./support/casualty";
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
  type NewPatient,
  type Registered,
} from "./support/journey";

/**
 * One-time submission tokens (GAP-057 and the duplicate-submission findings of
 * the 16 Oct verification, DS-01..DS-70), in the browser.
 *
 * Every covered form carries a fresh token per render. Each form below is
 * filled on its screen, read as the browser would send it, and then sent
 * twice the way a form without JavaScript (or a replay) would be: once back to
 * back, and once (on a fresh render, a new token) twice at the same moment.
 * Each pair writes one record, and the second answer says "Already recorded:
 * this form was sent once already." The records are counted on the screens.
 *
 *  1. Registration (the plain form and the confirmed "Register as a new
 *     patient" form), a casualty arrival, and two staff registering the same
 *     patient's arrival from two forms at once (GAP-023: one arrival, the
 *     other refused, pointing at it). A post without a token still registers.
 *     A registration form sent again lands on the very patient it registered,
 *     on either path, even with later records of the same name and mobile.
 *  2. An OPD visit on a TPA payer: pre-authorisation raised and decided,
 *     consultation note, laboratory and imaging orders, a note addendum, a
 *     study raised at the radiology desk, a part quantity dispensed, a manual
 *     charge, a single charge and Post All, the claim and its outcome. Two
 *     different orders on the pad and two different charges still go on.
 *  3. Inpatient stays: OPD vitals, admission advised, nursing notes, ward
 *     vitals, round notes and discharge. Two vitals sets taken later both go
 *     on the chart; notes and vitals posted without a token behave as before.
 *  4. A surgery planned, a batch received, a ward indent, new masters rows
 *     (service, ward, bed, consultant, drug, payer, login) and a specialty
 *     field moved up. Two different forms for one new username at the same
 *     moment: one login, the other refused as taken (not a server error).
 *  5. The prescription pad (DG-07): the same form sent twice adds one line,
 *     whether or not "Add it again" is ticked; a post without a token still
 *     meets the duplicate-drug question as before.
 *
 * WRITES DATA (patients, visits, stays, orders, charges, bills, a claim, a
 * surgery, stock, an indent and masters rows): run it against a disposable
 * server, or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(15 * 60_000);

/* ── Sending a form as it stands ─────────────────────────────────────────── */

type Fields = [string, string][];
type Sent = { status: number; location: string; flash: string | null };

/** Every field the form sends, as the browser would send it (its token included), plus the button's own name/value. */
async function fieldsOf(form: Locator, submitter?: [string, string]): Promise<Fields> {
  await expect(form).toHaveCount(1);
  const fields = await form.evaluate((el) =>
    [...new FormData(el as HTMLFormElement)].map(([k, v]) => [k, typeof v === "string" ? v : ""] as [string, string])
  );
  expect(fields.some(([k]) => k.startsWith("$ACTION_ID_")), "the form posts a server action").toBe(true);
  expect(fields.find(([k]) => k === SUBMISSION_FIELD)?.[1] ?? "", "the form carries its one-time token").toMatch(
    /^[A-Za-z0-9_-]{16,64}$/
  );
  return submitter ? [...fields, submitter] : fields;
}

const tokenOf = (f: Fields) => f.find(([k]) => k === SUBMISSION_FIELD)?.[1] ?? "";
const withoutToken = (f: Fields): Fields => f.filter(([k]) => k !== SUBMISSION_FIELD);

/** The flash message a response set for the next page, or null. */
function flashOf(res: APIResponse): string | null {
  for (const h of res.headersArray()) {
    if (h.name.toLowerCase() !== "set-cookie") continue;
    const m = /^rf_flash=([^;]*)/.exec(h.value);
    if (!m || !m[1]) continue;
    let v = m[1];
    for (let i = 0; i < 4 && v.startsWith("%"); i++) v = decodeURIComponent(v);
    try {
      return (JSON.parse(v) as { message: string }).message;
    } catch {
      return v;
    }
  }
  return null;
}

/** One post of the fields to `path`, as a form without JavaScript sends it, from the signed-in page. Redirects are not followed. */
async function send(page: Page, path: string, fields: Fields): Promise<Sent> {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  const res = await page.request.post(path, {
    multipart: body,
    maxRedirects: 0,
    failOnStatusCode: false,
    // A fresh connection per post, so two sent together really run together.
    headers: { Origin: new URL(page.url()).origin, Connection: "close" },
    timeout: 60_000,
  });
  return { status: res.status(), location: res.headers()["location"] ?? "", flash: flashOf(res) };
}

/** The same form twice, one after the other. */
async function backToBack(page: Page, path: string, fields: Fields): Promise<[Sent, Sent]> {
  const a = await send(page, path, fields);
  const b = await send(page, path, fields);
  return [a, b];
}

/** The same form twice, at the same moment. */
async function together(page: Page, path: string, fields: Fields): Promise<[Sent, Sent]> {
  const [a, b] = await Promise.all([send(page, path, fields), send(page, path, fields)]);
  return [a, b];
}

/**
 * One of the two answers is the action's own (a redirect, with `done` as its
 * message when given), the other "Already recorded"; back to back, the second
 * is the one. Returns the action's own answer.
 */
function expectOnce(pair: [Sent, Sent], what: string, done?: string | RegExp | null, ordered = false): Sent {
  const describe = pair.map((s) => `${s.status} ${s.location} [${s.flash ?? ""}]`).join(" | ");
  for (const s of pair) expect(s.status, `${what}: both answer with a redirect (${describe})`).toBe(303);
  const already = pair.filter((s) => s.flash === ALREADY_SENT);
  expect(already.length, `${what}: exactly one answer says "${ALREADY_SENT}" (${describe})`).toBe(1);
  if (ordered) expect(pair[1].flash, `${what}: the second one, back to back (${describe})`).toBe(ALREADY_SENT);
  const first = pair.find((s) => s.flash !== ALREADY_SENT)!;
  if (done === null) expect(first.flash, `${what}: the first is not a refusal (${describe})`).toBeNull();
  else if (done !== undefined) expect(first.flash ?? "", `${what}: the first is the action's own answer (${describe})`).toMatch(done);
  return first;
}

const once = (pair: [Sent, Sent], what: string, done?: string | RegExp | null) => expectOnce(pair, `${what}, back to back`, done, true);
const onceTogether = (pair: [Sent, Sent], what: string, done?: string | RegExp | null) =>
  expectOnce(pair, `${what}, at the same moment`, done);

/** Load `path` and wait for its content (not the loading skeleton). */
async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await pageShown(page);
}

/* ── People ──────────────────────────────────────────────────────────────── */

let seq = 0;
/** A new patient for this run: realistic details, a mobile number unique to the run (prefixes 60 to 77). */
function person(name: string, sex: "Male" | "Female", age: string, address: string): NewPatient {
  seq += 1;
  return { name, sex, age, address, phone: `${59 + seq}${RUN}` };
}

/** The patients registered with this mobile number, on the patient register. */
async function patientsWithPhone(page: Page, phone: string): Promise<number> {
  await open(page, `/patients?q=${phone}`);
  return page.locator("tbody tr").filter({ hasText: /RFH\/\d{4}\/\d{5}/ }).count();
}

/** The registration form, filled for `p` with consent ticked. */
async function filledRegistration(page: Page, p: NewPatient): Promise<Locator> {
  await open(page, "/patients/new");
  const form = page.locator('form:has(input[name="consent"])');
  await form.locator('input[name="name"]').fill(p.name);
  await form.locator('input[name="age"]').fill(p.age);
  await form.locator('select[name="sex"]').selectOption({ label: p.sex });
  await form.locator('input[name="phone"]').fill(p.phone);
  await form.locator('textarea[name="address"]').fill(p.address);
  // Required, and unique across patients: a fresh number for every form.
  await form.locator('input[name="aadhaar"]').fill(testAadhaar());
  await form.locator('input[name="consent"]').check();
  return form;
}

/* ── 1 · Front desk ──────────────────────────────────────────────────────── */

test("registration: the same form sent twice registers one patient, on the plain and the confirmed path; no token, as before", async ({ page }) => {
  await signInAs(page, "front_desk");

  // The plain form, back to back: the second lands on the patient the first registered.
  const a = person("Revathi Chandrasekaran", "Female", "34", "No. 7, Gandhi Street, Mylapore, Chennai 600004");
  let pair = await backToBack(page, "/patients/new", await fieldsOf(await filledRegistration(page, a)));
  const first = once(pair, "registration", "Patient registered successfully.");
  expect(pair[1].location, "the second lands on the patient the first registered").toBe(first.location);
  expect(await patientsWithPhone(page, a.phone)).toBe(1);

  // The plain form, twice at the same moment.
  const b = person("Senthil Murugan", "Male", "46", "No. 22, Anna Salai, Saidapet, Chennai 600015");
  pair = await together(page, "/patients/new", await fieldsOf(await filledRegistration(page, b)));
  onceTogether(pair, "registration", "Patient registered successfully.");
  expect(await patientsWithPhone(page, b.phone)).toBe(1);

  // The confirmed "Register as a new patient" form (same name and mobile as
  // patient a): sent twice, one more patient, not two.
  const toConfirm = () => confirmedRegistration(page, a);
  pair = await backToBack(page, "/patients/new", await toConfirm());
  once(pair, "confirmed registration", "Patient registered successfully.");
  expect(await patientsWithPhone(page, a.phone)).toBe(2);
  pair = await together(page, "/patients/new", await toConfirm());
  onceTogether(pair, "confirmed registration", "Patient registered successfully.");
  expect(await patientsWithPhone(page, a.phone)).toBe(3);

  // A post without a token (a page opened before tokens): registered as before.
  const c = person("Kalaivani Ramasamy", "Female", "29", "No. 3, Kamarajar Salai, Madurai 625009");
  const plain = await send(page, "/patients/new", withoutToken(await fieldsOf(await filledRegistration(page, c))));
  expect(plain.status).toBe(303);
  expect(plain.flash).toBe("Patient registered successfully.");
  expect(await patientsWithPhone(page, c.phone)).toBe(1);
});

/** The confirmed "Register as a new patient" form for `p` (a record of the same name and mobile exists), as served. */
async function confirmedRegistration(page: Page, p: NewPatient): Promise<Fields> {
  const aadhaar = await (await filledRegistration(page, p)).locator('input[name="aadhaar"]').inputValue();
  await page.getByRole("button", { name: "Register Patient" }).click();
  await page.waitForURL(/\/patients\/new\?duplicate=\d+$/);
  // Loaded as served (a client navigation renders the form without the
  // fields a form without JavaScript posts); what was typed is held for it,
  // all but the Aadhaar number, which the clerk types again.
  await page.reload();
  await pageShown(page);
  await expect(page.getByRole("button", { name: "Register as a new patient" })).toBeVisible();
  const form = page.locator('form:has(input[name="consent"])');
  await form.locator('input[name="aadhaar"]').fill(aadhaar);
  return fieldsOf(form, ["confirmDuplicate", "1"]);
}

test("registration sent again lands on the patient that very form registered, not a later one of the same name and mobile", async ({ page }) => {
  await signInAs(page, "front_desk");
  const p = person("Muthulakshmi Rajagopal", "Female", "41", "No. 14, Thiruvalluvar Street, Thanjavur 613001");

  // The plain form registers the first record of this name and mobile.
  const plain = await fieldsOf(await filledRegistration(page, p));
  const first = await send(page, "/patients/new", plain);
  expect(first.flash).toBe("Patient registered successfully.");
  expect(first.location).toMatch(/\/patients\/\d+$/);

  // A confirmed form registers a second record; another confirmed form, a third (the newest).
  const confirmed = await confirmedRegistration(page, p);
  const second = await send(page, "/patients/new", confirmed);
  expect(second.flash).toBe("Patient registered successfully.");
  const third = await send(page, "/patients/new", await confirmedRegistration(page, p));
  expect(third.flash).toBe("Patient registered successfully.");
  expect(new Set([first.location, second.location, third.location]).size, "three records").toBe(3);

  // Each form sent again: written once, and it lands on its own patient.
  const plainAgain = await send(page, "/patients/new", plain);
  expect(plainAgain.flash).toBe(ALREADY_SENT);
  expect(plainAgain.location, "the plain form lands on the first record, not the newest").toBe(first.location);
  const confirmedAgain = await send(page, "/patients/new", confirmed);
  expect(confirmedAgain.flash).toBe(ALREADY_SENT);
  expect(confirmedAgain.location, "the confirmed form lands on the record it registered, not the newest").toBe(second.location);
  expect(await patientsWithPhone(page, p.phone)).toBe(3);
});

/** The casualty intake for a registered patient, filled: acuity and complaint, a consultant and the arrival mode. */
async function filledArrival(page: Page, p: Registered, complaint: string): Promise<Locator> {
  await open(page, `/emergency/new?patientId=${p.id}`);
  const form = page.locator('form:has(input[name="level"])');
  await form.locator("label").filter({ hasText: "Red: immediate" }).click();
  await form.locator('input[name="complaint"]').fill(complaint);
  // Both start empty since D-35 and CR-P1.
  await chooseReceiverAndMode(form);
  return form;
}

/** Rows on the casualty board for the patient. */
async function arrivalsOnBoard(page: Page, p: Registered): Promise<number> {
  await open(page, "/emergency");
  return rowFor(page, p.uhid).count();
}

test("casualty: the same arrival form sent twice opens one arrival; two forms for one patient at once open one, the other refused", async ({ page }) => {
  await signInAs(page, "front_desk");
  const a = await registerPatient(page, person("Manikandan Velu", "Male", "52", "No. 11, Periyar Nagar, Vellore 632001"));
  const b = await registerPatient(page, person("Saroja Annamalai", "Female", "61", "No. 40, Big Bazaar Street, Trichy 620008"));
  const c = await registerPatient(page, person("Dinesh Kumar Pandian", "Male", "38", "No. 5, Bharathiyar Road, Coimbatore 641044"));

  let pair = await backToBack(page, "/emergency/new", await fieldsOf(await filledArrival(page, a, "Crushing chest pain for thirty minutes, sweating")));
  const arrived = once(pair, "casualty arrival", null);
  expect(arrived.location).toMatch(/\/emergency\?arrived=\d+$/);
  expect(await arrivalsOnBoard(page, a)).toBe(1);

  pair = await together(page, "/emergency/new", await fieldsOf(await filledArrival(page, b, "Sudden weakness of the right arm and leg since morning")));
  onceTogether(pair, "casualty arrival", null);
  expect(await arrivalsOnBoard(page, b)).toBe(1);

  // GAP-023: two staff, two forms (two tokens), the same patient, the same moment.
  const one = await fieldsOf(await filledArrival(page, c, "Fall from a two-wheeler, head injury, vomited twice"));
  const two = await fieldsOf(await filledArrival(page, c, "Road traffic accident, scalp laceration, drowsy"));
  expect(tokenOf(one)).not.toBe(tokenOf(two));
  const [x, y] = await Promise.all([send(page, "/emergency/new", one), send(page, "/emergency/new", two)]);
  const opened = [x, y].find((s) => s.flash === null);
  const refused = [x, y].find((s) => s.flash !== null);
  expect(opened, `one arrival opened (${JSON.stringify([x, y])})`).toBeTruthy();
  expect(refused?.flash ?? "", "the other refused, naming the open arrival").toMatch(
    new RegExp(`^Not registered\\. ${rx(c.name)} already has an open casualty arrival \\(Red: immediate, arrived .+, Waiting\\)\\.`)
  );
  // It points at the open arrival: the board opens with it highlighted.
  expect(refused!.location).toBe(opened!.location);
  expect(await arrivalsOnBoard(page, c)).toBe(1);

  // A third form for the same patient later: refused the same way.
  const later = await send(page, "/emergency/new", await fieldsOf(await filledArrival(page, c, "Head injury, review")));
  expect(later.flash ?? "").toMatch(/already has an open casualty arrival/);
  expect(await arrivalsOnBoard(page, c)).toBe(1);
  // And on screen, from the form: the board opens on the open arrival with the refusal.
  await filledArrival(page, c, "Head injury, second review");
  await page.getByRole("button", { name: "Register Arrival" }).click();
  await page.waitForURL((u) => u.pathname === "/emergency" && u.search === new URL(opened!.location, page.url()).search);
  await expect(page.getByText(/already has an open casualty arrival/).first()).toBeVisible();
  expect(await arrivalsOnBoard(page, c)).toBe(1);
});

/* ── 2 · An OPD visit on a TPA payer ─────────────────────────────────────── */

type Mode = "back to back" | "at the same moment";
const MODES: Mode[] = ["back to back", "at the same moment"];

/** Send the form twice in this mode. */
const replay = (page: Page, mode: Mode, path: string, f: Fields) =>
  mode === "back to back" ? backToBack(page, path, f) : together(page, path, f);
/** The pair wrote once, as `expectOnce` says for this mode. */
const wroteOnce = (mode: Mode, pair: [Sent, Sent], what: string, done?: string | RegExp | null) =>
  mode === "back to back" ? once(pair, what, done) : onceTogether(pair, what, done);

const DEPARTMENT = "General Medicine";
const TPA = "Arogya TPA Services";
const STATIN = "Tab. Atorvastatin 10mg";

type Visit = Registered & { encounterId: string; mode: Mode };

const investigations = (page: Page) => panel(page, /^Investigations$/);
const postedLines = (page: Page, text: string) => panel(page, /^Posted Charges/).locator("tr[data-line-id]").filter({ hasText: text });

/** The consultation's order form with the first option matching `option` chosen. */
async function filledOrder(page: Page, encounterId: string, option: RegExp, history?: string): Promise<{ form: Locator; name: string }> {
  await open(page, `/doctor/consult/${encounterId}`);
  const form = investigations(page).locator('form:has(select[name="serviceId"])');
  const opt = form.locator('select[name="serviceId"] option').filter({ hasText: option }).first();
  const name = ((await opt.textContent()) ?? "").replace(/\s*·\s*₹[\d,]+\s*$/, "").trim();
  await form.locator('select[name="serviceId"]').selectOption((await opt.getAttribute("value"))!);
  if (history) await form.locator('textarea[name="clinicalHistory"]').fill(history);
  return { form, name };
}

test("an OPD visit: pre-auth, note, orders, addendum, radiology desk, part dispense, charges and claim, each sent twice, written once", async ({ page }) => {
  // Two visits on a TPA payer: the first takes every form back to back, the second at the same moment.
  await signInAs(page, "front_desk");
  const people = [
    person("Gowri Shankar Iyer", "Male", "44", "No. 18, Lloyds Road, Royapettah, Chennai 600014"),
    person("Bhuvaneswari Raghunathan", "Female", "39", "No. 6, Venkatesa Agraharam, Mylapore, Chennai 600004"),
  ];
  const visits: Visit[] = [];
  for (const [i, mode] of MODES.entries()) {
    const p = await registerPatient(page, people[i]);
    await bookWalkIn(page, p.id, DEPARTMENT, undefined, TPA);
    visits.push({ ...p, mode, encounterId: "" });
  }

  await signInAs(page, "doctor");
  for (const v of visits) {
    v.encounterId = await openConsultation(page, v.uhid, DEPARTMENT);
    const consult = `/doctor/consult/${v.encounterId}`;

    await test.step(`consultation note, ${v.mode}`, async () => {
      await open(page, consult);
      await fillRemainingRequired(noteForm(page), "Fever with body aches for three days; no localising signs.");
      const pair = await replay(page, v.mode, consult, await fieldsOf(noteForm(page), ["intent", "sign"]));
      wroteOnce(v.mode, pair, "consultation note", "Consultation note signed and saved.");
      await open(page, consult);
      await expect(page.getByText(/^Signed by /)).toHaveCount(1);
    });

    await test.step(`laboratory and imaging orders, ${v.mode}`, async () => {
      const lab = await filledOrder(page, v.encounterId, /^Random Blood Sugar/);
      let pair = await replay(page, v.mode, consult, await fieldsOf(lab.form));
      wroteOnce(v.mode, pair, "laboratory order", "Investigation ordered.");
      const xray = await filledOrder(page, v.encounterId, /^X-Ray Chest PA View/, "Cough with fever for a week; rule out pneumonia.");
      pair = await replay(page, v.mode, consult, await fieldsOf(xray.form));
      wroteOnce(v.mode, pair, "imaging order", "Imaging study ordered. It is on the Radiology worklist.");
      await open(page, consult);
      await expect(investigations(page).getByRole("listitem").filter({ hasText: lab.name })).toHaveCount(1);
      await expect(investigations(page).getByRole("listitem").filter({ hasText: xray.name })).toHaveCount(1);
    });

    if (v.mode === "back to back") {
      await test.step("two different orders from the pad, one after the other, both go on", async () => {
        await open(page, consult);
        await orderInvestigation(page, "lab", /^C-Reactive Protein/);
        await orderInvestigation(page, "lab", /^Erythrocyte Sedimentation Rate/);
      });
    }

    await test.step(`note addendum, ${v.mode}`, async () => {
      const text =
        v.mode === "back to back"
          ? "Addendum: the patient recalls a rash with amoxicillin in childhood; allergy history updated."
          : "Addendum: the temperature at home was 102 F last night, as reported by the attendant.";
      await open(page, consult);
      await page.locator("summary").filter({ hasText: "Add addendum" }).first().click();
      const form = page.locator('form:has(textarea[name="text"])').first();
      await form.locator('textarea[name="text"]').fill(text);
      const pair = await replay(page, v.mode, consult, await fieldsOf(form));
      wroteOnce(v.mode, pair, "note addendum", "Addendum signed and added beneath the note.");
      await open(page, consult);
      await expect(page.getByText(text, { exact: true })).toHaveCount(1);
    });

    await open(page, consult);
    await prescribe(page, { name: STATIN, dose: "1 tab", frequency: "0-0-1", duration: "5 days", quantity: "10" });
  }

  await signInAs(page, "insurance");
  for (const v of visits) {
    await test.step(`pre-authorisation raised and decided, ${v.mode}`, async () => {
      const pre = `/insurance/${v.encounterId}`;
      await open(page, pre);
      const raise = page.locator('form:has(textarea[name="diagnosis"])');
      await raise.locator('textarea[name="diagnosis"]').fill("Acute febrile illness, under evaluation");
      await raise.locator('input[name="estimatedAmount"]').fill("25000");
      let pair = await replay(page, v.mode, pre, await fieldsOf(raise));
      wroteOnce(v.mode, pair, "pre-authorisation request", "Pre-authorisation request raised.");
      await open(page, pre);
      const decide = page.locator('form:has(input[name="approvedAmount"])');
      pair = await replay(page, v.mode, pre, await fieldsOf(decide, ["decision", "approved"]));
      wroteOnce(v.mode, pair, "payer decision", "Payer decision recorded.");
    });
  }

  await signInAs(page, "radiology");
  for (const v of visits) {
    await test.step(`study raised at the radiology desk, ${v.mode}`, async () => {
      await open(page, "/radiology");
      const form = page.locator('form:has(select[name="encounterId"])');
      await form.locator('select[name="encounterId"]').selectOption(v.encounterId);
      const opt = form.locator('select[name="serviceId"] option').filter({ hasText: /^X-Ray Limb \/ Joint/ }).first();
      await form.locator('select[name="serviceId"]').selectOption((await opt.getAttribute("value"))!);
      await form.locator('input[name="clinicalHistory"]').fill("Pain and swelling of the right knee after a fall.");
      const pair = await replay(page, v.mode, "/radiology", await fieldsOf(form));
      wroteOnce(v.mode, pair, "study raised at the radiology desk", "Imaging study ordered.");
      await open(page, "/radiology");
      await expect(page.getByRole("row").filter({ hasText: v.uhid }).filter({ hasText: "X-Ray Limb / Joint" })).toHaveCount(1);
    });
  }

  await signInAs(page, "pharmacy");
  const issueRow = (p: Page) => p.getByRole("row").filter({ hasText: STATIN }).first();
  for (const v of visits) {
    await test.step(`5 of 10 issued, ${v.mode}`, async () => {
      const counter = `/pharmacy/${v.encounterId}`;
      await open(page, counter);
      const form = issueRow(page).locator('form:has(input[name="prescriptionId"])');
      await form.locator('input[name="qty"]').fill("5");
      const pair = await replay(page, v.mode, counter, await fieldsOf(form));
      wroteOnce(v.mode, pair, "part quantity issued", "Medicine dispensed.");
      await open(page, counter);
      // Issued once: 5 of the 10.
      await expect(issueRow(page).locator("td").nth(2)).toHaveText("5");
    });
  }
  await test.step("the other 5 issued later from the counter, as a new issue", async () => {
    const counter = `/pharmacy/${visits[0].encounterId}`;
    await open(page, counter);
    await issueRow(page).locator('input[name="qty"]').fill("5");
    await issueRow(page).getByRole("button", { name: "Issue" }).click();
    await expect(page.getByText("Medicine dispensed.", { exact: true }).first()).toBeVisible();
    await open(page, counter);
    await expect(issueRow(page).locator("td").nth(2)).toHaveText("10");
  });

  await signInAs(page, "billing");
  for (const v of visits) {
    const bill = `/billing/${v.encounterId}`;
    await test.step(`a manual charge, ${v.mode}`, async () => {
      const desc = v.mode === "back to back" ? "Nebulisation, two sessions" : "Surgical dressing, small wound";
      await open(page, bill);
      const manual = page.locator('form:has(input[name="description"]:not([type="hidden"]))');
      await manual.locator('input[name="description"]').fill(desc);
      await manual.locator('select[name="category"]').selectOption("Nursing");
      await manual.locator('input[name="qty"]').fill("1");
      await manual.locator('input[name="rate"]').fill("250");
      const pair = await replay(page, v.mode, bill, await fieldsOf(manual));
      wroteOnce(v.mode, pair, "manual charge", "Charge added to the bill.");
      await open(page, bill);
      await expect(postedLines(page, desc)).toHaveCount(1);
    });

    if (v.mode === "back to back") {
      await test.step("two different charges added one after the other, both go on", async () => {
        for (const desc of ["IV cannulation", "Oxygen therapy, two hours"]) {
          await open(page, bill);
          const manual = page.locator('form:has(input[name="description"]:not([type="hidden"]))');
          await manual.locator('input[name="description"]').fill(desc);
          await manual.locator('select[name="category"]').selectOption("Nursing");
          await manual.locator('input[name="rate"]').fill("150");
          await manual.getByRole("button", { name: "Add Charge" }).click();
          await expect(page.getByText("Charge added to the bill.", { exact: true }).first()).toBeVisible();
        }
        await open(page, bill);
        await expect(postedLines(page, "IV cannulation")).toHaveCount(1);
        await expect(postedLines(page, "Oxygen therapy, two hours")).toHaveCount(1);
      });
    }

    await test.step(`one charge posted, then Post All, ${v.mode}`, async () => {
      await open(page, bill);
      const item = page.locator("tr[data-source]").filter({ hasText: "Random Blood Sugar" }).first();
      let pair = await replay(page, v.mode, bill, await fieldsOf(item.locator("form")));
      wroteOnce(v.mode, pair, "one charge posted", "Charge posted to the bill.");
      await open(page, bill);
      await expect(postedLines(page, "Random Blood Sugar")).toHaveCount(1);
      const all = page.locator("form").filter({ has: page.getByRole("button", { name: /^Post All/ }) });
      pair = await replay(page, v.mode, bill, await fieldsOf(all));
      wroteOnce(v.mode, pair, "Post All", "All pending charges posted to the bill.");
      await open(page, bill);
      await expect(postedLines(page, "X-Ray Chest PA View")).toHaveCount(1);
      await expect(postedLines(page, "X-Ray Limb / Joint")).toHaveCount(1);
      await generateFinalBill(page);
      await page.waitForURL(new RegExp(`/print/bill/${v.encounterId}$`));
    });
  }

  await signInAs(page, "insurance");
  for (const v of visits) {
    await test.step(`claim submitted and settled, ${v.mode}`, async () => {
      const claimPage = `/insurance/claims/${v.encounterId}`;
      await open(page, claimPage);
      const submit = page.locator("form").filter({ has: page.getByRole("button", { name: /^Submit Claim/ }) });
      let pair = await replay(page, v.mode, claimPage, await fieldsOf(submit));
      wroteOnce(v.mode, pair, "claim", "Claim submitted to the payer.");
      await open(page, claimPage);
      const outcome = page.locator('form:has(input[name="settledAmount"])');
      // The amounts start empty (D-17): settled in full, nothing disallowed.
      const settled = outcome.locator('input[name="settledAmount"]');
      await settled.fill((await settled.getAttribute("max")) ?? "");
      await outcome.locator('input[name="disallowedAmount"]').fill("0");
      pair = await replay(page, v.mode, claimPage, await fieldsOf(outcome, ["outcome", "settled"]));
      wroteOnce(v.mode, pair, "claim outcome", "Claim outcome recorded.");
    });
  }
});

/* ── 3 · Inpatient stays ─────────────────────────────────────────────────── */

type Stay = Visit & { admissionId: string };

/** A set of vitals typed into a vitals form. */
async function typeVitals(form: Locator, v: { bp: string; pulse: string; temp: string; spo2: string }): Promise<void> {
  await form.locator('input[name="bp"]').fill(v.bp);
  await form.locator('input[name="pulse"]').fill(v.pulse);
  await form.locator('input[name="temp"]').fill(v.temp);
  await form.locator('input[name="spo2"]').fill(v.spo2);
}

/** "3 on chart": the vitals sets on the stay's chart (the OPD triage reading included). */
async function vitalsOnChart(page: Page, admissionId: string): Promise<string> {
  await open(page, `/nurse/inpatients/${admissionId}`);
  return (await panel(page, "Record Vitals").getByText(/^\d+ on chart$/).innerText()).trim();
}

/** Rows of the stay's nursing notes holding `text`. */
async function nursingNotes(page: Page, admissionId: string, text: string): Promise<number> {
  await open(page, `/nurse/inpatients/${admissionId}`);
  // One list with the ward round notes since hospital feedback round 1 (1.4): its nursing entries.
  return panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="nursing"]').filter({ hasText: text }).count();
}

/** At least one vacant bed on the board, turning round a bed in Cleaning if need be (as housekeeping does). */
async function vacantBed(page: Page): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await open(page, "/beds");
    if ((await page.locator('a[href^="/beds/"][title$=" · Vacant"]').count()) > 0) return;
    const cleaning = page.locator('a[href^="/beds/"][title*=" · Cleaning"]').first();
    expect(await cleaning.count(), "a vacant bed, or one in Cleaning to turn round").toBeGreaterThan(0);
    await open(page, (await cleaning.getAttribute("href"))!);
    await page.getByRole("button", { name: /Mark Clean/ }).click();
    await expect(page.getByText("Bed cleaned and ready for the next admission.")).toBeVisible();
  }
}

test("inpatient stays: OPD vitals, admission advised, nursing notes, ward vitals, round notes and discharge, each sent twice, written once", async ({ page }) => {
  await signInAs(page, "front_desk");
  const people = [
    person("Murugesan Thangavel", "Male", "67", "No. 9, Mettu Street, Thanjavur 613001"),
    person("Jayalakshmi Venkatraman", "Female", "58", "No. 31, North Car Street, Srirangam, Trichy 620006"),
  ];
  const stays: Stay[] = [];
  for (const [i, mode] of MODES.entries()) {
    const p = await registerPatient(page, people[i]);
    await bookWalkIn(page, p.id, DEPARTMENT);
    stays.push({ ...p, mode, encounterId: "", admissionId: "" });
  }

  await signInAs(page, "nurse");
  for (const s of stays) {
    await test.step(`OPD vitals, ${s.mode}`, async () => {
      await open(page, "/nurse");
      const href = await rowFor(page, s.uhid).locator('a[href^="/nurse/vitals/"]').first().getAttribute("href");
      s.encounterId = href?.match(/\/nurse\/vitals\/(\d+)$/)?.[1] ?? "";
      expect(s.encounterId, "the visit on the nurse's queue").not.toBe("");
      await open(page, href!);
      const form = page.locator('form:has(input[name="bp"])');
      await typeVitals(form, { bp: "138/88", pulse: "92", temp: "100.4", spo2: "95" });
      const pair = await replay(page, s.mode, href!, await fieldsOf(form));
      wroteOnce(s.mode, pair, "OPD vitals", "Vitals recorded. The patient is ready for consultation.");
    });
  }

  await signInAs(page, "doctor");
  for (const s of stays) {
    await test.step(`note signed with admission advised, ${s.mode}`, async () => {
      expect(await openConsultation(page, s.uhid, DEPARTMENT)).toBe(s.encounterId);
      const consult = `/doctor/consult/${s.encounterId}`;
      await open(page, consult);
      await fillRemainingRequired(noteForm(page), "Community-acquired pneumonia; admit for intravenous antibiotics.");
      const pair = await replay(page, s.mode, consult, await fieldsOf(noteForm(page), ["intent", "advise"]));
      wroteOnce(s.mode, pair, "admission advised", "Note signed. Admission advised; the front desk will allot a bed.");
    });
  }

  await signInAs(page, "front_desk");
  for (const s of stays) {
    await vacantBed(page);
    await open(page, `/admissions/${s.encounterId}/admit`);
    await page.locator('label:has(input[name="bedId"])').first().click();
    await page.locator('input[name="attendantName"]').fill("Selvi Murugesan");
    await page.locator('input[name="attendantPhone"]').fill("9840156723");
    // The admission type starts empty and is required (UI-B2-PREFILL): chosen as the old default was.
    await page.locator('select[name="admissionType"]').selectOption("Planned");
    await page.getByRole("button", { name: "Confirm Admission" }).click();
    await page.waitForURL(/\/beds\?admitted=\d+/);
  }

  await signInAs(page, "nurse");
  for (const s of stays) {
    await open(page, "/nurse/inpatients");
    const href = await rowFor(page, s.uhid).locator('a[href^="/nurse/inpatients/"]').first().getAttribute("href");
    s.admissionId = href?.match(/\/nurse\/inpatients\/(\d+)$/)?.[1] ?? "";
    expect(s.admissionId, "the stay on the ward list").not.toBe("");
    const chart = `/nurse/inpatients/${s.admissionId}`;
    // The OPD reading, sent twice, is one set on the chart.
    expect(await vitalsOnChart(page, s.admissionId)).toBe("1 on chart");

    await test.step(`nursing note, ${s.mode}`, async () => {
      const text =
        s.mode === "back to back"
          ? "Febrile at 14:00, 101.2 F. Paracetamol given as charted. Oral fluids encouraged."
          : "Comfortable on room air. Ambulated to washroom with support. Attendant briefed.";
      await open(page, chart);
      const form = page.locator('form:has(textarea[name="note"])');
      await form.locator('textarea[name="note"]').fill(text);
      const pair = await replay(page, s.mode, chart, await fieldsOf(form));
      wroteOnce(s.mode, pair, "nursing note", "Nursing note added to the chart.");
      expect(await nursingNotes(page, s.admissionId, text)).toBe(1);
    });

    await test.step(`ward vitals, ${s.mode}`, async () => {
      await open(page, chart);
      const form = page.locator('form:has(input[name="bp"])');
      await typeVitals(form, { bp: "130/84", pulse: "88", temp: "99.8", spo2: "96" });
      const pair = await replay(page, s.mode, chart, await fieldsOf(form));
      wroteOnce(s.mode, pair, "ward vitals", "Vitals added to the chart.");
      expect(await vitalsOnChart(page, s.admissionId)).toBe("2 on chart");
    });

    if (s.mode === "back to back") {
      await test.step("two later vitals sets, from the chart, both go on", async () => {
        for (const v of [
          { bp: "126/80", pulse: "84", temp: "99.0", spo2: "97" },
          { bp: "122/78", pulse: "80", temp: "98.6", spo2: "98" },
        ]) {
          await open(page, chart);
          const form = page.locator('form:has(input[name="bp"])');
          await typeVitals(form, v);
          await form.getByRole("button", { name: "Save Vitals" }).click();
          await expect(page.getByText("Vitals added to the chart.", { exact: true }).first()).toBeVisible();
        }
        expect(await vitalsOnChart(page, s.admissionId)).toBe("4 on chart");
      });

      await test.step("a nursing note posted without a token (a page from before tokens): as before, each post adds one", async () => {
        const text = "Night shift: slept well, no fresh complaints. IV line patent.";
        await open(page, chart);
        const form = page.locator('form:has(textarea[name="note"])');
        await form.locator('textarea[name="note"]').fill(text);
        const fields = withoutToken(await fieldsOf(form));
        for (const sent of [await send(page, chart, fields), await send(page, chart, fields)]) {
          expect(sent.status).toBe(303);
          expect(sent.flash).toBe("Nursing note added to the chart.");
        }
        expect(await nursingNotes(page, s.admissionId, text)).toBe(2);
      });
    }
  }

  await signInAs(page, "doctor");
  for (const s of stays) {
    const chart = `/doctor/inpatients/${s.admissionId}`;
    const rounds = () => page.getByRole("heading", { level: 3, name: "Ward Round Note", exact: true });

    await test.step(`ward round note, ${s.mode}`, async () => {
      await open(page, chart);
      const form = page.locator('form:has(input[name="templateKey"])').filter({ has: page.getByRole("button", { name: "Save Round Note" }) });
      await form.locator('textarea[name^="f_"]').first().fill("Day 1: afebrile since morning, crepitations reducing. Continue antibiotics.");
      await fillRemainingRequired(form, "Day 1: afebrile since morning, crepitations reducing. Continue antibiotics.");
      const pair = await replay(page, s.mode, chart, await fieldsOf(form));
      wroteOnce(s.mode, pair, "ward round note", "Round note signed and saved.");
      await open(page, chart);
      await expect(rounds()).toHaveCount(1);
    });

    await test.step(`discharge summary drafted and signed, ${s.mode}`, async () => {
      // Step 3: the discharge needs a signed summary, drafted on its own page.
      await draftAndSignSummary(page, Number(s.admissionId), {
        finalDiagnosis: "Community-acquired pneumonia, right lower lobe, resolved.",
        courseInHospital: "Treated with intravenous antibiotics; afebrile from day 2, crepitations cleared.",
        conditionAtDischarge: "Recovered; discharged on oral antibiotics with review in one week.",
      });
    });

    await test.step(`discharge, ${s.mode}`, async () => {
      await open(page, chart);
      // The form sits behind "Start discharge" (D-43).
      await startDischarge(page);
      const form = page.locator("form").filter({ has: page.locator("button", { hasText: "Complete Discharge" }) });
      const pair = await replay(page, s.mode, chart, await fieldsOf(form));
      const done = wroteOnce(s.mode, pair, "discharge", "Patient discharged. The discharge summary is ready to print.");
      expect(done.location).toMatch(new RegExp(`/print/discharge-summary/${s.encounterId}$`));
      await open(page, chart);
      await expect(page.getByRole("heading", { name: "Discharged", exact: true })).toHaveCount(1);
    });
  }
});

/* ── 4 · Surgery, stores and masters ─────────────────────────────────────── */

/** Type or choose each value into the form's control of that name. */
async function fillNamed(form: Locator, values: Record<string, string>): Promise<void> {
  for (const [name, value] of Object.entries(values)) {
    const control = form.locator(`[name="${name}"]:not([type="hidden"])`).first();
    if ((await control.evaluate((el) => el.tagName)) === "SELECT") await control.selectOption(value);
    else await control.fill(value);
  }
}

/** Rows of the screen's tables with a cell reading exactly `text`. */
const rowsWithCell = (page: Page, text: string) =>
  page.locator("tbody tr").filter({ has: page.getByRole("cell", { name: text, exact: true }) });

test("a surgery, a received batch, a ward indent, new masters rows and a field moved: each form sent twice, written once", async ({ page }) => {
  await signInAs(page, "front_desk");
  const p = await registerPatient(page, person("Ponnusamy Arumugam", "Male", "63", "No. 27, Kumaran Road, Tiruppur 641601"));

  await signInAs(page, "doctor");
  for (const [mode, procedure] of [
    ["back to back", "Total knee replacement, left"],
    ["at the same moment", "Arthroscopic meniscectomy, right knee"],
  ] as [Mode, string][]) {
    await test.step(`surgery planned, ${mode}`, async () => {
      const path = `/surgeries/new?patientId=${p.id}`;
      await open(page, path);
      const form = page.locator('form:has(input[name="procedureName"])');
      await form.locator('input[name="procedureName"]').fill(procedure);
      const surgeon = form.locator('select[name="surgeonId"]');
      if (!(await surgeon.inputValue())) await surgeon.selectOption({ index: 1 });
      const pair = await replay(page, mode, path, await fieldsOf(form));
      wroteOnce(mode, pair, "surgery planned", /^Surgery planned as tentative\./);
      await open(page, "/surgeries");
      await expect(page.getByRole("row").filter({ hasText: p.uhid }).filter({ hasText: procedure })).toHaveCount(1);
    });
  }

  await signInAs(page, "pharmacy");
  for (const [mode, batchNo] of [
    ["back to back", `MK${RUN}A`],
    ["at the same moment", `MK${RUN}B`],
  ] as [Mode, string][]) {
    await test.step(`batch received, ${mode}`, async () => {
      await open(page, "/pharmacy/stock");
      const form = page.locator('form:has(input[name="batchNo"])');
      const drug = form.locator('select[name="drugId"] option').filter({ hasText: /^Tab\. Montelukast/ }).first();
      await form.locator('select[name="drugId"]').selectOption((await drug.getAttribute("value"))!);
      const expiry = new Date();
      expiry.setFullYear(expiry.getFullYear() + 2);
      await fillNamed(form, { batchNo, qty: "100", expiryAt: expiry.toISOString().slice(0, 10) });
      const pair = await replay(page, mode, "/pharmacy/stock", await fieldsOf(form));
      wroteOnce(mode, pair, "batch received", "Stock batch received.");
      await open(page, "/pharmacy/stock");
      await expect(page.getByRole("row").filter({ hasText: batchNo })).toHaveCount(1);
    });
  }

  for (const mode of MODES) {
    await test.step(`ward indent, ${mode}`, async () => {
      await open(page, "/pharmacy/indents");
      const form = page.locator('form:has(input[name="qtyRequested"])');
      // No ward is chosen for the nurse (UI-14): the first ward on the list.
      await form.locator('select[name="wardId"]').selectOption({ index: 1 });
      const drug = form.locator('select[name="drugId"] option').filter({ hasText: /^Tab\. Montelukast/ }).first();
      await form.locator('select[name="drugId"]').selectOption((await drug.getAttribute("value"))!);
      await form.locator('input[name="qtyRequested"]').fill("40");
      const indents = () => page.locator("tbody tr").filter({ hasText: "Tab. Montelukast" });
      const before = await indents().count();
      const pair = await replay(page, mode, "/pharmacy/indents", await fieldsOf(form));
      wroteOnce(mode, pair, "ward indent", "Ward indent raised.");
      await open(page, "/pharmacy/indents");
      await expect(indents()).toHaveCount(before + 1);
    });
  }

  await signInAs(page, "admin");
  const tail = RUN.slice(-4);
  const masters: { path: string; what: string; done: string; values: (mode: Mode) => Record<string, string>; key: string }[] = [
    {
      path: "/masters/services",
      what: "new service",
      done: "Service saved.",
      key: "name",
      values: (m) => ({ name: m === "back to back" ? "Plaster Slab Application" : "Suture Removal", category: "Procedure", rate: "450" }),
    },
    {
      path: "/masters/wards",
      what: "new ward",
      done: "Ward saved.",
      key: "name",
      values: (m) => ({ name: m === "back to back" ? `Day Care ${tail}` : `Step-Down ${tail}`, roomType: "Day Care", dailyRate: "1800" }),
    },
    {
      path: "/masters/beds",
      what: "new bed",
      done: "Bed saved.",
      key: "bedNumber",
      values: (m) => ({ bedNumber: m === "back to back" ? `G-${tail}A` : `G-${tail}B` }),
    },
    {
      path: "/masters/consultants",
      what: "new consultant",
      done: "Consultant saved.",
      key: "name",
      values: (m) => ({
        // Late in the alphabet, so no list that defaults to its first consultant changes.
        name: m === "back to back" ? "Dr. Vasanthi Venkatesan" : "Dr. Yamuna Thiagarajan",
        qualification: "MBBS, MD (General Medicine)",
        regNo: `TNMC/${tail}${m === "back to back" ? "1" : "2"}`,
        department: "General Medicine",
      }),
    },
    {
      path: "/masters/drugs",
      what: "new drug",
      done: "Drug saved.",
      key: "name",
      values: (m) => ({
        name: m === "back to back" ? "Tab. Rosuvastatin" : "Tab. Bisoprolol",
        form: "Tablet",
        strength: m === "back to back" ? "10mg" : "5mg",
        unitRate: "9",
        reorderLevel: "50",
      }),
    },
    {
      path: "/masters/payers",
      what: "new payer",
      done: "Payer saved.",
      key: "name",
      values: (m) => ({
        name: m === "back to back" ? "Southern Textiles Pvt Ltd" : "Kaveri Engineering Works",
        type: "corporate",
        copayPercent: "0",
        coveredRoomRate: "2500",
      }),
    },
  ];
  for (const m of masters) {
    for (const mode of MODES) {
      await test.step(`${m.what}, ${mode}`, async () => {
        await open(page, m.path);
        const values = m.values(mode);
        const form = page.locator(`form:has([name="${m.key}"]:not([type="hidden"]))`).first();
        // A bed goes in the first ward on the list.
        if (m.path === "/masters/beds") await form.locator('select[name="wardId"]').selectOption({ index: 1 });
        await fillNamed(form, values);
        const before = await rowsWithCell(page, values[m.key]).count();
        const pair = await replay(page, mode, m.path, await fieldsOf(form));
        wroteOnce(mode, pair, m.what, m.done);
        await open(page, m.path);
        await expect(rowsWithCell(page, values[m.key])).toHaveCount(before + 1);
      });
    }
  }

  for (const mode of MODES) {
    await test.step(`new login, ${mode}`, async () => {
      assertPasswordWritesAllowed();
      const username = `${mode === "back to back" ? "anitha" : "rajesh"}.k${tail}`;
      await open(page, "/masters/users");
      const form = page.locator('form:has(input[name="username"])');
      // Added disabled: no extra one-click card or switcher entry is left behind.
      await fillNamed(form, {
        name: mode === "back to back" ? "Anitha Kannan" : "Rajesh Kumaravel",
        username,
        role: "nurse",
        password: freshPassword("Ward"),
        active: "disabled",
      });
      const pair = await replay(page, mode, "/masters/users", await fieldsOf(form));
      wroteOnce(mode, pair, "new login", /^User saved\./);
      await open(page, "/masters/users");
      await expect(page.locator(`tr[data-username="${username}"]`)).toHaveCount(1);
    });
  }

  await test.step("two forms (two tokens) for the same new username at the same moment: one login, the other refused, never an error", async () => {
    const username = `meena.s${tail}`;
    const filled = async (name: string): Promise<Fields> => {
      await open(page, "/masters/users");
      const form = page.locator('form:has(input[name="username"])');
      await fillNamed(form, { name, username, role: "nurse", password: freshPassword("Ward"), active: "disabled" });
      return fieldsOf(form);
    };
    const one = await filled("Meena Sundaram");
    const two = await filled("Meena Subramanian");
    expect(tokenOf(one)).not.toBe(tokenOf(two));
    const pair = await Promise.all([send(page, "/masters/users", one), send(page, "/masters/users", two)]);
    const describe = pair.map((s) => `${s.status} ${s.location} [${s.flash ?? ""}]`).join(" | ");
    for (const s of pair) expect(s.status, `both answer with a redirect (${describe})`).toBe(303);
    expect(pair.filter((s) => /^User saved\./.test(s.flash ?? "")), describe).toHaveLength(1);
    expect(pair.filter((s) => s.flash === `The username "${username}" is already taken.`), describe).toHaveLength(1);
    await open(page, "/masters/users");
    await expect(page.locator(`tr[data-username="${username}"]`)).toHaveCount(1);
  });

  await test.step("a specialty field moved up: once per form", async () => {
    // An inactive specialty of this run's own, with three note fields.
    const name = "Dermatology";
    await open(page, "/masters/specialties");
    const edit = page.getByRole("link", { name: `Edit ${name}`, exact: true });
    if ((await edit.count()) === 0) {
      const add = panel(page, "Add Specialty").locator("form");
      await add.getByRole("textbox", { name: "Name", exact: true }).fill(name);
      await add.getByLabel("Status").selectOption("inactive");
      await add.getByRole("button", { name: "Add Specialty" }).click();
      await expect(page.getByText("Specialty saved.").first()).toBeVisible();
    }
    await open(page, "/masters/specialties");
    // The Edit link jumps to its form (#edit-form, UI-38). Opened again from that same address it would only
    // scroll, not reload, leaving the forms as the last action left them: open the address without it.
    const href = (await page.getByRole("link", { name: `Edit ${name}`, exact: true }).getAttribute("href"))!.split("#")[0];
    const fieldsTable = () => panel(page, /Note Fields/).locator("tbody tr");
    const order = async () => {
      await open(page, href);
      return (await fieldsTable().locator("td:nth-child(2)").allInnerTexts()).map((t) => t.trim());
    };
    for (const label of ["Lesion site", "Lesion size", "Distribution"]) {
      if ((await order()).includes(label)) continue;
      const add = panel(page, "Add Note Field").locator("form");
      await add.getByRole("textbox", { name: "Label", exact: true }).fill(label);
      await add.getByRole("button", { name: "Add Field" }).click();
      await expect(page.getByText(`Field added to ${name} notes.`).first()).toBeVisible();
    }
    for (const mode of MODES) {
      const before = await order();
      const last = before[before.length - 1];
      const form = fieldsTable().filter({ hasText: last }).locator("form").filter({ has: page.locator('input[name="direction"][value="up"]') });
      const pair = await replay(page, mode, href, await fieldsOf(form));
      wroteOnce(mode, pair, "field moved up", "Field order saved.");
      const after = await order();
      // One place up, not two.
      expect(after).toEqual([...before.slice(0, -2), last, before[before.length - 2]]);
    }
  });
});

/* ── 5 · The prescription pad (DG-07) ────────────────────────────────────── */

const CETIRIZINE = "Tab. Cetirizine 10mg";

/** The consultation's prescription form, filled for `drug`; "Add it again" ticked whenever the pad asks. */
async function filledRx(page: Page, consult: string, drug: string): Promise<{ form: Locator; again: boolean }> {
  await open(page, consult);
  const pad = panel(page, /^Prescription$/);
  expect(await chooseDrug(pad, drug), `${drug} is a stocked item`).toBe(true);
  await pad.getByRole("combobox", { name: "Dose", exact: true }).selectOption("1 tab");
  await pad.getByRole("combobox", { name: "Frequency", exact: true }).selectOption("0-0-1");
  await pad.getByRole("combobox", { name: "Duration", exact: true }).selectOption("5 days");
  await pad.getByRole("spinbutton", { name: /^Quantity/ }).fill("5");
  const tick = pad.getByRole("checkbox", { name: "Add it again as a second line" });
  const again = (await tick.count()) > 0;
  if (again) await tick.check();
  return { form: pad.locator('form:has(select[name="drugId"])'), again };
}

test("the prescription pad: the same form sent twice adds one line, with 'Add it again' ticked or not", async ({ page }) => {
  await signInAs(page, "front_desk");
  const p = await registerPatient(page, person("Kalaivani Sekar", "Female", "34", "No. 22, Bharathi Street, Puducherry 605001"));
  await bookWalkIn(page, p.id, DEPARTMENT);

  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, p.uhid, DEPARTMENT);
  const consult = `/doctor/consult/${encounterId}`;
  const lines = async () => {
    await open(page, consult);
    return panel(page, /^Prescription$/).getByRole("listitem").filter({ hasText: CETIRIZINE }).count();
  };

  await test.step("the first line, its form sent twice back to back (no 'Add it again'): one line", async () => {
    const { form, again } = await filledRx(page, consult, CETIRIZINE);
    expect(again, "the first line is not a repeat").toBe(false);
    once(await backToBack(page, consult, await fieldsOf(form)), "first prescription line", "Added to the prescription.");
    expect(await lines()).toBe(1);
  });

  await test.step("a second line with 'Add it again' ticked, sent twice back to back: one more line", async () => {
    const { form, again } = await filledRx(page, consult, CETIRIZINE);
    expect(again, "the pad asks to confirm a second line").toBe(true);
    const fields = await fieldsOf(form);
    expect(fields).toContainEqual(["confirmDuplicate", "yes"]);
    once(await backToBack(page, consult, fields), "second line, 'Add it again' ticked", "Added to the prescription.");
    expect(await lines()).toBe(2);
  });

  await test.step("a third line with 'Add it again' ticked, sent twice at the same moment: one more line", async () => {
    const { form, again } = await filledRx(page, consult, CETIRIZINE);
    expect(again).toBe(true);
    onceTogether(await together(page, consult, await fieldsOf(form)), "third line, 'Add it again' ticked", "Added to the prescription.");
    expect(await lines()).toBe(3);
  });

  await test.step("posted without a token, as before: the duplicate check still asks before a repeat", async () => {
    const { form } = await filledRx(page, consult, CETIRIZINE);
    const plain = withoutToken(await fieldsOf(form)).filter(([k]) => k !== "confirmDuplicate");
    const sent = await send(page, consult, plain);
    expect(sent.status).toBe(303);
    expect(sent.flash ?? "").toMatch(/is already on this prescription\. To add a second line of it, tick "Add it again"/);
    expect(await lines()).toBe(3);
  });
});
