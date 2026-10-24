import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import {
  RUN,
  bookLatestFreeSlot,
  bookWalkIn,
  chooseArrivalPayer,
  isoDay,
  loginName,
  noteForm,
  openConsultation,
  recordFollowUp,
  registerPatient,
  signInAs,
  signNote,
  type NewPatient,
  type Registered,
} from "./support/journey";
import { control, fillField, fillRemainingRequired, pageShown, panel, rowFor, selectField } from "./support/ui";
import { chooseReceiverAndMode } from "./support/casualty";

/**
 * Closing a visit without a consultation (GAP-004, GAP-009; owner decision),
 * in the browser, against the real server action:
 *
 *  1. The front desk closes a walk-in as Entered in Error from the OPD queue:
 *     it leaves the front desk's, the nurse's and the doctor's queues, the
 *     record shows the closure with the reason, the note and who closed it,
 *     the History tab has its audit row, the consultation screen shows the
 *     closure instead of the note, and the patient can be booked again the
 *     same day with the same consultant.
 *  2. Entered in Error is refused once vitals are recorded (a stale form sent
 *     after the nurse saved them), and only Left Without Being Seen is offered
 *     from then on.
 *  3. A doctor marks a waiting patient Left Without Being Seen from the
 *     doctor's queue, and is offered nothing else.
 *  4. A red casualty arrival closed as Left Without Being Seen leaves the
 *     casualty board and the red casualty alert.
 *  5. Crafted calls to the action from the administrator and from pharmacy
 *     are refused and change nothing.
 *  6. A second close of the same visit (a stale tab) is refused, and two
 *     closes sent at the same moment close it once.
 *  7. An appointment whose arrival opened a visit entered in error is
 *     cancelled; one whose patient left unseen stays Arrived and is never
 *     marked seen (Mark Seen locks the visit as closeVisit does), and a visit
 *     whose appointment is already marked Seen is not closed either way.
 *     Skipped if the consultant has no free slot left today.
 *  8. Crafted closures the server refuses with no change: a doctor's Entered
 *     in Error, an empty or free-text reason, a note over 200 characters.
 *  9. On a visit already closed, crafted vitals, a signed note and an order,
 *     and a charge from the billing screen, are each refused with their
 *     message and nothing is recorded; a surgery planned on it (or on another
 *     patient's visit) is refused.
 * 10. A follow-up booked for an appointment whose visit was closed unseen goes
 *     back on the to-book list (lapsed, not booked: the Upcoming tab for a
 *     7-day review), reads what happened instead of Attended, can be
 *     cancelled (a second patient's), and is booked again: the same follow-up,
 *     Attended back to Booked, with the closed visit and its reason on its
 *     history (owner decision). Skipped if the consultant has no free slot
 *     left today.
 *
 * WRITES DATA (new patients, visits, one casualty arrival, closures): run it
 * on a disposable copy, or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const BOTH = ["Entered in Error", "Left Without Being Seen"];
const LWBS_ONLY = ["Left Without Being Seen"];

const person = (name: string, sex: "Male" | "Female", age: string, prefix: string, address: string): NewPatient => ({
  name,
  age,
  sex,
  phone: `${prefix}${RUN}`,
  address,
});

/** The OPD walk-in consultant, from the first booking: the appointment test books with the same one. */
let consultantId = "";

/* ── Helpers ─────────────────────────────────────────────────────────────── */

/** The row's "Close visit" fold-out. */
function closeControl(row: Locator): Locator {
  return row.locator("[data-close-visit]");
}

/** The closures (optgroup labels) the row's control offers. */
async function offered(row: Locator): Promise<string[]> {
  return closeControl(row)
    .locator("optgroup")
    .evaluateAll((groups) => groups.map((g) => g.getAttribute("label") ?? ""));
}

/** The encounter the row's control closes. */
async function encounterOf(row: Locator): Promise<string> {
  const id = (await closeControl(row).getAttribute("data-close-visit")) ?? "";
  expect(id, "the row's visit").toMatch(/^\d+$/);
  return id;
}

/** Open the row's fold-out, choose the reason, add the note, and close the visit. */
async function closeFromRow(row: Locator, reason: string, note?: string): Promise<void> {
  const control = closeControl(row);
  // A refused close comes back with the fold-out still open (the row is kept, not
  // remounted), and a click on the summary would fold it shut: open it only if shut.
  if (!(await control.evaluate((d) => (d as HTMLDetailsElement).open))) await control.locator("summary").click();
  await control.getByRole("combobox", { name: "Reason for closing the visit" }).selectOption({ label: reason });
  if (note) await control.getByRole("textbox", { name: "Note (optional)" }).fill(note);
  await control.getByRole("button", { name: "Close Visit", exact: true }).click();
}

async function expectToast(page: Page, text: string): Promise<void> {
  await expect(page.getByText(text, { exact: true }).first()).toBeVisible();
}

/** Register a patient as the front desk and book a General Medicine walk-in. */
async function walkIn(page: Page, p: NewPatient): Promise<Registered> {
  const r = await registerPatient(page, p);
  const booked = await bookWalkIn(page, r.id, DEPARTMENT);
  consultantId ||= booked.consultantId;
  return r;
}

/** The patient's visits on the record, newest first. */
function visitRows(page: Page): Locator {
  return panel(page, "All Visits").locator("tbody tr");
}

async function alertKeys(page: Page): Promise<string[]> {
  const res = await page.request.get("/api/alerts");
  expect(res.ok(), "/api/alerts answers").toBe(true);
  return (((await res.json()).alerts ?? []) as { key: string }[]).map((a) => a.key);
}

/**
 * Send a form on the current screen by hand, as a form without JavaScript
 * would (every field, the action's id among them), with `fields` set over
 * what it holds, to the current path. The action runs and its redirect is
 * followed; its flash shows on the next screen opened.
 */
async function sendForm(form: Locator, fields: Record<string, string>): Promise<void> {
  const actionKey = (await form.locator('input[name^="$ACTION_ID_"]').first().getAttribute("name")) ?? "";
  expect(actionKey, "the form's action id").toMatch(/^\$ACTION_ID_[0-9a-f]+$/);
  await form.evaluate(async (el, fields) => {
    const fd = new FormData(el as HTMLFormElement);
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    await fetch(location.pathname, { method: "POST", body: fd });
  }, fields);
}

/** A second signed-in browser for another role, so two people work at once. */
async function second(browser: Browser, role: Parameters<typeof signInAs>[1]): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signInAs(page, role);
  return page;
}

/* ── 1. Entered in Error from the front desk's queue ─────────────────────── */

test("the front desk closes a walk-in as Entered in Error: off every queue, on the record with reason and author", async ({
  page,
}) => {
  const clerk = await loginName(page, "front_desk");
  await signInAs(page, "front_desk");
  const p = await walkIn(
    page,
    person("Meenakshi Sundaram", "Female", "46", "71", "22, Lakshmi Road, Shivajinagar, Pune 411005")
  );

  await page.goto("/opd");
  await pageShown(page);
  const row = rowFor(page, p.uhid);
  await expect(row).toContainText("Waiting");
  // Nothing recorded yet: both closures are offered, nothing chosen in advance.
  expect(await offered(row)).toEqual(BOTH);
  await expect(closeControl(row).locator('select[name="reason"]')).toHaveValue("");
  const encounterId = await encounterOf(row);

  const note = `Booked against the wrong record at the desk (${RUN})`;
  await closeFromRow(row, "Wrong patient", note);
  await page.waitForURL(/\/opd$/);
  await expectToast(page, "Visit closed as Entered in Error. It has left the queues.");
  await pageShown(page);
  await expect(rowFor(page, p.uhid)).toHaveCount(0);

  await test.step("the record shows the closure, the reason, the note and who closed it", async () => {
    await page.goto(`/patients/${p.id}?tab=visits`);
    const visit = visitRows(page).filter({ hasText: "Entered in Error" });
    await expect(visit).toHaveCount(1);
    await expect(visit.locator("[data-visit-closure]")).toContainText("Wrong patient");
    await expect(visit.locator("[data-visit-closure]")).toContainText(`closed by ${clerk}`);
    await expect(visit.locator("[data-visit-closure]")).toContainText(note);

    await page.goto(`/patients/${p.id}?tab=history`);
    const entry = panel(page, "History").locator("li").filter({ hasText: "closed as Entered in Error" });
    await expect(entry).toHaveCount(1);
    await expect(entry).toContainText("Closed");
    await expect(entry).toContainText("Visit");
    await expect(entry).toContainText(clerk);
    await expect(entry).toContainText("Reason: Wrong patient");

    // Not "in today's OPD" any more: neither the banner nor the record says so.
    await page.goto(`/patients/${p.id}`);
    await expect(panel(page, "Right Now")).not.toContainText("In today");
    await expect(page.locator("[data-patient-banner]")).not.toContainText("OPD ·");
  });

  await test.step("the nurse's and the doctor's queues no longer list it", async () => {
    await signInAs(page, "nurse");
    await page.goto("/nurse");
    await pageShown(page);
    await expect(rowFor(page, p.uhid)).toHaveCount(0);

    await signInAs(page, "doctor");
    await page.goto("/doctor");
    await pageShown(page);
    await expect(rowFor(page, p.uhid)).toHaveCount(0);
  });

  await test.step("the consultation screen shows the closure in place of the note", async () => {
    await page.goto(`/doctor/consult/${encounterId}`);
    const closed = panel(page, "Visit Closed");
    await expect(closed).toContainText("Entered in Error");
    await expect(closed).toContainText("Wrong patient");
    await expect(page.getByRole("button", { name: /Sign & Save Note/ })).toHaveCount(0);
  });

  await test.step("the same-day booking rule no longer sees it: booked again, no second-visit question", async () => {
    await signInAs(page, "front_desk");
    await bookWalkIn(page, p.id, DEPARTMENT);
    await pageShown(page);
    await expect(rowFor(page, p.uhid)).toContainText("Waiting");
  });
});

/* ── 2. Entered in Error after vitals ────────────────────────────────────── */

test("Entered in Error is refused once vitals are recorded; Left Without Being Seen is still possible", async ({
  page,
  browser,
}) => {
  await signInAs(page, "front_desk");
  const p = await walkIn(
    page,
    person("Ramesh Chandra Iyer", "Male", "61", "72", "5, Bhandarkar Road, Deccan Gymkhana, Pune 411004")
  );
  await page.goto("/opd");
  await pageShown(page);
  const row = rowFor(page, p.uhid);
  expect(await offered(row), "before vitals").toEqual(BOTH);

  // The nurse takes vitals while the front desk's screen is still open.
  const nurse = await second(browser, "nurse");
  await nurse.goto("/nurse");
  await rowFor(nurse, p.uhid).getByRole("link", { name: "Record Vitals" }).click();
  await nurse.waitForURL(/\/nurse\/vitals\/\d+$/);
  const form = nurse.locator("form").filter({ has: nurse.locator('input[name="bp"]') });
  await fillField(form, /^BP/, "142/90");
  await fillField(form, /^Pulse/, "88");
  await nurse.getByRole("button", { name: "Save Vitals" }).click();
  await nurse.waitForURL(/\/nurse$/);
  await nurse.context().close();

  // The front desk's form, sent after the vitals landed: refused, nothing changes.
  await closeFromRow(row, "Duplicate visit");
  await page.waitForURL(/\/opd$/);
  await expectToast(
    page,
    "Not closed. This visit already has vitals recorded, so it cannot be marked Entered in Error. If the patient left before being seen, close it as Left Without Being Seen."
  );
  await pageShown(page);
  await expect(rowFor(page, p.uhid)).toContainText("Vitals Done");
  expect(await offered(rowFor(page, p.uhid)), "after vitals").toEqual(LWBS_ONLY);

  await closeFromRow(rowFor(page, p.uhid), "Declined to wait");
  await page.waitForURL(/\/opd$/);
  await expectToast(page, "Visit closed as Left Without Being Seen. It has left the queues.");
  await pageShown(page);
  await expect(rowFor(page, p.uhid)).toHaveCount(0);

  await page.goto(`/patients/${p.id}?tab=visits`);
  const visit = visitRows(page).filter({ hasText: "Left Without Being Seen" });
  await expect(visit).toHaveCount(1);
  await expect(visit).toContainText("Declined to wait");
});

/* ── 3. A doctor: Left Without Being Seen only ───────────────────────────── */

test("a doctor marks a waiting patient Left Without Being Seen, and is offered nothing else", async ({ page }) => {
  const doctor = await loginName(page, "doctor");
  await signInAs(page, "front_desk");
  const p = await walkIn(
    page,
    person("Farhana Begum Shaikh", "Female", "29", "73", "Flat 3, Noor Manzil, Kondhwa, Pune 411048")
  );

  await signInAs(page, "doctor");
  await page.goto("/doctor");
  await pageShown(page);
  const row = rowFor(page, p.uhid);
  await expect(row).toContainText("Waiting");
  expect(await offered(row), "a doctor is offered Left Without Being Seen only").toEqual(LWBS_ONLY);
  const encounterId = await encounterOf(row);

  await closeFromRow(row, "Left before being called in");
  await page.waitForURL(/\/doctor$/);
  await expectToast(page, "Visit closed as Left Without Being Seen. It has left the queues.");
  await pageShown(page);
  await expect(rowFor(page, p.uhid)).toHaveCount(0);

  await page.goto(`/patients/${p.id}?tab=visits`);
  const visit = visitRows(page).filter({ hasText: "Left Without Being Seen" });
  await expect(visit.locator("[data-visit-closure]")).toContainText("Left before being called in");
  await expect(visit.locator("[data-visit-closure]")).toContainText(`closed by ${doctor}`);

  await page.goto(`/doctor/consult/${encounterId}`);
  await expect(panel(page, "Visit Closed")).toContainText("Left Without Being Seen");
});

/* ── 4. The casualty board and the red alert ─────────────────────────────── */

test("a red casualty arrival closed as Left Without Being Seen leaves the board and the red alert", async ({ page }) => {
  await signInAs(page, "front_desk");
  const p = await registerPatient(
    page,
    person("Gopal Krishnan Pillai", "Male", "67", "74", "18, Karve Road, Kothrud, Pune 411038")
  );
  await page.goto(`/emergency/new?patientId=${p.id}`);
  const intake = page.locator('form:has(input[name="level"])');
  await intake.locator("label").filter({ hasText: "Red: immediate" }).click();
  await intake.locator('input[name="complaint"]').fill("Breathlessness at rest since the morning, lips bluish");
  // The consultant and the arrival mode start empty (D-35, CR-P1).
  await chooseReceiverAndMode(intake);
  await page.getByRole("button", { name: "Register Arrival" }).click();
  await page.waitForURL(/\/emergency\?arrived=\d+$/);
  const triageId = new URL(page.url()).searchParams.get("arrived") ?? "";
  const alertKey = `casualty-red-${triageId}`;

  await signInAs(page, "nurse");
  expect(await alertKeys(page), "the red arrival raises the casualty alert").toContain(alertKey);
  await page.goto("/emergency");
  await pageShown(page);
  const row = rowFor(page, p.uhid);
  await expect(row).toContainText("Waiting");
  expect(await offered(row)).toEqual(BOTH);

  await closeFromRow(row, "Did not answer when called", "Called three times at the casualty door");
  await page.waitForURL(/\/emergency$/);
  await expectToast(page, "Visit closed as Left Without Being Seen. It has left the queues.");
  await pageShown(page);
  await expect(rowFor(page, p.uhid)).toHaveCount(0);
  expect(await alertKeys(page), "the alert is gone").not.toContain(alertKey);

  await page.goto("/nurse");
  await pageShown(page);
  await expect(rowFor(page, p.uhid)).toHaveCount(0);

  await signInAs(page, "doctor");
  expect(await alertKeys(page), "the doctor's alert is gone too").not.toContain(alertKey);
});

/* ── 5. Crafted calls from roles that may not close ──────────────────────── */

test("crafted calls from the administrator and from pharmacy are refused and change nothing", async ({ page }) => {
  await signInAs(page, "front_desk");
  const p = await walkIn(
    page,
    person("Lakshmi Narayanan", "Female", "52", "75", "9, Model Colony, Shivajinagar, Pune 411016")
  );
  await page.goto("/opd");
  await pageShown(page);
  const row = rowFor(page, p.uhid);
  const encounterId = await encounterOf(row);
  // What the form posts without JavaScript: the action's id travels as a field name.
  const actionKey = (await closeControl(row).locator('input[name^="$ACTION_ID_"]').getAttribute("name")) ?? "";
  expect(actionKey, "the Close Visit action's id on the form").toMatch(/^\$ACTION_ID_[0-9a-f]+$/);

  /**
   * Post the Close Visit form by hand, from the signed-in user's current
   * screen, to /opd (a page that carries the action), as a form without
   * JavaScript would send it.
   */
  const crafted = async (reason: string, returnTo: string) =>
    page.evaluate(
      async ({ actionKey, encounterId, reason, returnTo }) => {
        const fd = new FormData();
        fd.append(actionKey, "");
        fd.append("encounterId", encounterId);
        fd.append("reason", reason);
        fd.append("returnTo", returnTo);
        await fetch("/opd", { method: "POST", body: fd });
      },
      { actionKey, encounterId, reason, returnTo }
    );

  await test.step("the administrator: offered nothing, and refused both closures by the role check (D-09)", async () => {
    await signInAs(page, "admin");
    await page.goto("/opd");
    await pageShown(page);
    await expect(rowFor(page, p.uhid)).toContainText("Waiting");
    await expect(page.locator("[data-close-visit]"), "no Close visit for the administrator").toHaveCount(0);

    for (const reason of ["Wrong patient", "Declined to wait"]) {
      await crafted(reason, "/opd");
      await page.goto("/opd");
      // A closure is clinical: the role check refuses the administrator before the closure rule.
      await expectToast(page, "Your role does not allow that action.");
      await pageShown(page);
      await expect(rowFor(page, p.uhid), `still waiting after "${reason}"`).toContainText("Waiting");
    }
  });

  await test.step("pharmacy: refused by role", async () => {
    await signInAs(page, "pharmacy");
    await page.goto("/pharmacy");
    await pageShown(page);
    // Refused before anything is read; sent back to where it came from.
    await crafted("Declined to wait", "/pharmacy");
    await page.goto("/pharmacy");
    await expectToast(page, "Your role does not allow that action.");
  });

  await test.step("the visit is untouched: still waiting, nothing on its history", async () => {
    await signInAs(page, "front_desk");
    await page.goto("/opd");
    await pageShown(page);
    await expect(rowFor(page, p.uhid)).toContainText("Waiting");
    expect(await offered(rowFor(page, p.uhid))).toEqual(BOTH);
    await page.goto(`/patients/${p.id}?tab=history`);
    // The record has no page title: wait for the tab's own panel before counting.
    await expect(panel(page, "History")).toBeVisible();
    await expect(panel(page, "History").locator("li").filter({ hasText: "closed as" })).toHaveCount(0);
  });
});

/* ── 6. Closing twice ────────────────────────────────────────────────────── */

test("a second close of the same visit is refused, and two closes at the same moment close it once", async ({
  page,
}) => {
  await signInAs(page, "front_desk");
  const first = await walkIn(
    page,
    person("Arjun Vasant Kulkarni", "Male", "38", "76", "41, Prabhat Road, Erandwane, Pune 411004")
  );
  const both = await walkIn(
    page,
    person("Sunita Devi Agarwal", "Female", "57", "77", "12, Koregaon Park Lane 5, Pune 411001")
  );

  await test.step("a stale tab sends the close again: refused", async () => {
    await page.goto("/opd");
    await pageShown(page);
    const stale = await page.context().newPage();
    await stale.goto("/opd");
    await pageShown(stale);

    await closeFromRow(rowFor(page, first.uhid), "Duplicate visit");
    await page.waitForURL(/\/opd$/);
    await expectToast(page, "Visit closed as Entered in Error. It has left the queues.");

    await closeFromRow(rowFor(stale, first.uhid), "Wrong patient");
    await stale.waitForURL(/\/opd$/);
    await expectToast(stale, "Not closed. This visit is already closed as Entered in Error.");
    await pageShown(stale);
    await expect(rowFor(stale, first.uhid)).toHaveCount(0);
    await stale.close();

    await page.goto(`/patients/${first.id}?tab=history`);
    const entries = panel(page, "History").locator("li").filter({ hasText: "closed as" });
    await expect(entries).toHaveCount(1);
    await expect(entries).toContainText("Reason: Duplicate visit");
  });

  await test.step("two closes sent at once: one is recorded", async () => {
    await page.goto("/opd");
    await pageShown(page);
    const encounterId = await encounterOf(rowFor(page, both.uhid));
    await page.evaluate(async (id) => {
      const form = document.querySelector<HTMLFormElement>(`[data-close-visit="${id}"] form`)!;
      form.querySelector<HTMLSelectElement>('select[name="reason"]')!.value = "Declined to wait";
      const send = () => fetch(location.pathname, { method: "POST", body: new FormData(form) });
      await Promise.all([send(), send()]);
    }, encounterId);

    await page.goto(`/patients/${both.id}?tab=history`);
    const entries = panel(page, "History").locator("li").filter({ hasText: "closed as Left Without Being Seen" });
    await expect(entries).toHaveCount(1);
    await page.goto("/opd");
    await pageShown(page);
    await expect(rowFor(page, both.uhid)).toHaveCount(0);
  });
});

/* ── 7. The linked appointment ───────────────────────────────────────────── */

test("an appointment arrival entered in error is cancelled; one left unseen stays Arrived and is never marked seen", async ({
  page,
}) => {
  await signInAs(page, "front_desk");
  const today = isoDay(new Date());

  /** Book today's latest free slot, mark it arrived; the appointment id, or "" with no slot left. */
  const arrive = async (p: Registered): Promise<string> => {
    const id = await bookLatestFreeSlot(page, today, consultantId, p.id, "Review of blood sugar readings");
    if (!id) return "";
    await page.goto(`/appointments/${id}`);
    await chooseArrivalPayer(page);
    await page.getByRole("button", { name: "Mark Arrived", exact: true }).click();
    await expect(page.getByText(/^Arrival recorded\. The patient has joined today/).first()).toBeVisible();
    return id;
  };
  // The header's status (the History below may name a status change too).
  const status = () => page.getByText("Status", { exact: true }).first().locator("..");

  const wrong = await registerPatient(
    page,
    person("Vikram Singh Rathore", "Male", "44", "78", "7, Sadashiv Peth, Pune 411030")
  );
  if (!consultantId) {
    // Run on its own: the first General Medicine consultant the booking screen offers (nothing is booked here).
    await page.goto(`/patients/${wrong.id}/book-opd?department=${encodeURIComponent(DEPARTMENT)}`);
    consultantId = await page.locator('input[name="consultantId"]:not([disabled])').first().inputValue();
  }
  expect(consultantId, "a General Medicine consultant").toMatch(/^\d+$/);
  const apptWrong = await arrive(wrong);
  test.skip(!apptWrong, "the consultant has no free slot left today");
  const left = await registerPatient(
    page,
    person("Anjali Deshpande", "Female", "33", "79", "28, Aundh Road, Aundh, Pune 411007")
  );
  const apptLeft = await arrive(left);
  test.skip(!apptLeft, "the consultant has no free slot left today");

  await page.goto("/opd");
  await pageShown(page);
  await closeFromRow(rowFor(page, wrong.uhid), "Wrong patient");
  await expectToast(
    page,
    "Visit closed as Entered in Error. It has left the queues. Its appointment is cancelled; book a new one if the patient is still to come."
  );
  await pageShown(page);
  await closeFromRow(rowFor(page, left.uhid), "Went to another hospital");
  await expectToast(page, "Visit closed as Left Without Being Seen. It has left the queues.");

  await page.goto(`/appointments/${apptWrong}`);
  await expect(status()).toContainText("Cancelled");
  await expect(page.getByText(/Arrival recorded in error: Wrong patient/).first()).toBeVisible();
  // The cancellation is on the appointment's own history too.
  await expect(panel(page, "History")).toContainText("Appointment cancelled: the visit its arrival opened was closed as Entered in Error");

  await page.goto(`/appointments/${apptLeft}`);
  await expect(status()).toContainText("Arrived");
  await expect(panel(page, "Visit Closed")).toContainText("Left Without Being Seen");
  await expect(page.getByRole("button", { name: "Mark Seen" })).toHaveCount(0);

  await test.step("Mark Seen still works on an open visit, and a crafted one is refused on the closed visit", async () => {
    const seen = await registerPatient(
      page,
      person("Harish Chandra Joshi", "Male", "70", "80", "3, Tilak Road, Sadashiv Peth, Pune 411030")
    );
    const apptSeen = await arrive(seen);
    test.skip(!apptSeen, "the consultant has no free slot left today");
    await page.goto(`/appointments/${apptSeen}`);
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Mark Seen" }) });
    const actionKey = (await form.locator('input[name^="$ACTION_ID_"]').getAttribute("name")) ?? "";
    expect(actionKey, "the Mark Seen action's id on the form").toMatch(/^\$ACTION_ID_[0-9a-f]+$/);

    // The same form, sent for the appointment whose patient left unseen.
    await page.evaluate(
      async ({ actionKey, id }) => {
        const fd = new FormData();
        fd.append(actionKey, "");
        fd.append("appointmentId", id);
        await fetch(location.pathname, { method: "POST", body: fd });
      },
      { actionKey, id: apptLeft }
    );
    await page.goto(`/appointments/${apptLeft}`);
    await expectToast(page, "Not marked seen. The visit this appointment opened was closed without a consultation.");
    await expect(status()).toContainText("Arrived");

    await page.goto(`/appointments/${apptSeen}`);
    await page.getByRole("button", { name: "Mark Seen" }).click();
    await expectToast(page, "Appointment marked as seen.");
    await expect(status()).toContainText("Seen");

    await test.step("marked Seen, its visit is not then closed either way: refused, the visit unchanged", async () => {
      for (const reason of ["Declined to wait", "Wrong patient"]) {
        await page.goto("/opd");
        await pageShown(page);
        await closeFromRow(rowFor(page, seen.uhid), reason);
        await expectToast(
          page,
          "Not closed. The appointment on this visit is already marked Seen, so the patient has been seen."
        );
      }
      await pageShown(page);
      await expect(rowFor(page, seen.uhid)).toContainText("Waiting");
      await page.goto(`/appointments/${apptSeen}`);
      await expect(status()).toContainText("Seen");
      await expect(panel(page, "Visit Closed")).toHaveCount(0);
      await page.goto(`/patients/${seen.id}?tab=history`);
      await expect(panel(page, "History")).toBeVisible();
      await expect(panel(page, "History").locator("li").filter({ hasText: "closed as" })).toHaveCount(0);
    });
  });
});

/* ── 8. Crafted closures the server refuses ──────────────────────────────── */

test("crafted closures are refused with no change: a doctor's Entered in Error, an empty or free-text reason, a long note", async ({
  page,
}) => {
  await signInAs(page, "front_desk");
  const p = await walkIn(
    page,
    person("Prakash Venkataraman", "Male", "49", "82", "16, Ganeshkhind Road, Model Colony, Pune 411016")
  );
  /** The Close Visit form on the patient's row of the current queue. */
  const closeForm = () => closeControl(rowFor(page, p.uhid)).locator("form");

  await test.step("a doctor's Entered in Error: refused, the visit stays open", async () => {
    await signInAs(page, "doctor");
    await page.goto("/doctor");
    await pageShown(page);
    // The doctor's form, with an Entered in Error reason it never offers.
    await sendForm(closeForm(), { reason: "Wrong patient" });
    await page.goto("/doctor");
    await expectToast(
      page,
      "Not closed. A doctor records Left Without Being Seen only; the front desk or a nurse marks a visit Entered in Error."
    );
    await pageShown(page);
    await expect(rowFor(page, p.uhid)).toContainText("Waiting");
    expect(await offered(rowFor(page, p.uhid))).toEqual(LWBS_ONLY);
  });

  await test.step("no reason, a reason off the lists, a note over 200 characters: refused", async () => {
    await signInAs(page, "front_desk");
    const tooLong = "Attendant said the patient went home before the token was called. ".repeat(4).trim().slice(0, 201);
    expect(tooLong.length).toBe(201);
    const cases: [Record<string, string>, string][] = [
      [{ reason: "" }, "Not closed. Choose why the visit is being closed."],
      [{ reason: "Patient changed their mind" }, "Not closed. Choose why the visit is being closed."],
      [{ reason: "Declined to wait", note: tooLong }, "Not closed. Keep the note under 200 characters."],
    ];
    for (const [fields, refusal] of cases) {
      await page.goto("/opd");
      await pageShown(page);
      await sendForm(closeForm(), fields);
      await page.goto("/opd");
      await expectToast(page, refusal);
      await pageShown(page);
      await expect(rowFor(page, p.uhid), `still waiting after ${JSON.stringify(fields.reason)}`).toContainText("Waiting");
    }
    expect(await offered(rowFor(page, p.uhid))).toEqual(BOTH);
  });

  await test.step("nothing on its history", async () => {
    await page.goto(`/patients/${p.id}?tab=history`);
    await expect(panel(page, "History")).toBeVisible();
    await expect(panel(page, "History").locator("li").filter({ hasText: "closed as" })).toHaveCount(0);
  });
});

/* ── 9. Nothing new lands on a closed visit ──────────────────────────────── */

test("on a closed visit, vitals, a signed note, an order, a charge and a surgery case are each refused, and nothing is recorded", async ({
  page,
}) => {
  await signInAs(page, "front_desk");
  // An open visit whose forms are sent with the closed visit's id.
  const donor = await walkIn(
    page,
    person("Rekha Subramanian", "Female", "41", "83", "8, Bhosale Nagar, Ganeshkhind, Pune 411007")
  );
  const shut = await walkIn(
    page,
    person("Imran Qureshi", "Male", "36", "84", "22, Nana Peth, Pune 411002")
  );
  await page.goto("/opd");
  await pageShown(page);
  const donorVisit = await encounterOf(rowFor(page, donor.uhid));
  const closedVisit = await encounterOf(rowFor(page, shut.uhid));
  await closeFromRow(rowFor(page, shut.uhid), "Duplicate visit");
  await page.waitForURL(/\/opd$/);
  await expectToast(page, "Visit closed as Entered in Error. It has left the queues.");

  await test.step("vitals: refused", async () => {
    await signInAs(page, "nurse");
    await page.goto(`/nurse/vitals/${donorVisit}`);
    const form = page.locator("form").filter({ has: page.locator('input[name="bp"]') });
    await sendForm(form, { encounterId: closedVisit, bp: "128/82", pulse: "84" });
    await page.goto("/nurse");
    await expectToast(page, "Not recorded. This visit has been closed, so no vitals can be added to it.");
  });

  await test.step("a signed note and an order: refused; the visit has no note, no vitals and no order", async () => {
    await signInAs(page, "doctor");
    await page.goto(`/doctor/consult/${donorVisit}`);
    await sendForm(noteForm(page), {
      encounterId: closedVisit,
      f_chief_complaint: "Headache since the morning.",
      f_provisional_diagnosis: "Tension-type headache.",
    });
    await page.goto(`/doctor/consult/${closedVisit}`);
    await expectToast(page, "Not signed. This visit has been closed, so no note can be added to it.");

    await page.goto(`/doctor/consult/${donorVisit}`);
    const order = page.locator("form").filter({ has: page.locator('select[name="serviceId"]') });
    const serviceId =
      (await order.locator('optgroup[label="Laboratory"] option').first().getAttribute("value")) ?? "";
    expect(serviceId, "a laboratory test on the order pad").toMatch(/^\d+$/);
    await sendForm(order, { encounterId: closedVisit, serviceId, returnTo: `/doctor/consult/${closedVisit}` });
    await page.goto(`/doctor/consult/${closedVisit}`);
    await expectToast(page, "This visit is closed. No further investigations can be ordered on it.");

    await expect(panel(page, "Visit Closed")).toContainText("Entered in Error");
    await expect(page.getByText(/^Signed by /)).toHaveCount(0);
    await expect(panel(page, /^Vitals$/)).toContainText("Nursing has not recorded a set yet");
    await page.goto(`/patients/${shut.id}?tab=investigations`);
    await expect(panel(page, /^Laboratory$/)).toContainText("No lab tests ordered");
  });

  await test.step("a charge from the billing screen: refused as a closed visit, not as a final bill", async () => {
    await signInAs(page, "billing");
    await page.goto(`/billing/${closedVisit}`);
    const addCharge = panel(page, /^Add Charge$/);
    await fillField(addCharge, /^Description/, "Inj. Ondansetron 4 mg");
    // No category is chosen for the clerk (UI-14): pick one.
    await selectField(addCharge, /^Category/, "Pharmacy");
    await control(addCharge, /^Rate/).fill("45");
    await addCharge.getByRole("button", { name: "Add Charge" }).click();
    await expectToast(page, "This visit was closed without a consultation; nothing can be charged or issued on it.");
    await expect(panel(page, /^Posted Charges/)).toContainText("nothing posted yet");
  });

  await test.step("a surgery case on it, or on another patient's visit: refused, nothing filed", async () => {
    await signInAs(page, "doctor");
    /** The Plan Surgery form for the closed visit's patient, sent with `encounterId` as its visit. */
    const plan = async (encounterId: string) => {
      await page.goto(`/surgeries/new?patientId=${shut.id}`);
      await pageShown(page);
      const form = page.locator("form").filter({ has: page.locator('input[name="procedureName"]') });
      test.skip((await form.count()) === 0, "no specialty performs surgery on this server");
      await form.locator('input[name="procedureName"]').fill("Excision of sebaceous cyst, left forearm");
      const surgeon = form.locator('select[name="surgeonId"]');
      if (!(await surgeon.inputValue())) {
        await surgeon.selectOption((await surgeon.locator("option:not([value=''])").first().getAttribute("value")) ?? "");
      }
      // The visit list offers neither; put it there as a crafted form would.
      await form.locator('select[name="encounterId"]').evaluate((el, id) => {
        const select = el as HTMLSelectElement;
        select.add(new Option(`Visit ${id}`, id));
        select.value = id;
      }, encounterId);
      await form.getByRole("button", { name: "Plan Surgery" }).click();
    };
    await plan(closedVisit);
    await expectToast(page, "Not planned. That visit was closed without a consultation. Choose another visit, or none.");
    await plan(donorVisit);
    await expectToast(page, "Not planned. That visit is not this patient's. Choose one of their own visits, or none.");
    await page.goto(`/patients/${shut.id}?tab=surgeries`);
    await expect(panel(page, /^Surgeries$/)).toContainText("No surgeries on record");
  });
});

/* ── 10. A follow-up whose visit was closed unseen ───────────────────────── */

test("a follow-up whose appointment's visit was closed unseen goes back on the to-book list, can be cancelled, and is booked again", async ({
  page,
}) => {
  const doctor = await loginName(page, "doctor");
  const instructions = "Review with fasting and post-meal sugar readings.";
  // The follow-up page's status: the "Status" microlabel's wrapper, with its badges.
  const status = () => page.getByText("Status", { exact: true }).first().locator("..");

  /**
   * Register the patient and walk them in; seen today, the note signed (the
   * visit is no longer open), a 7-day review asked for; the front desk books
   * the review for today, the patient arrives for it (the follow-up is
   * Attended) and leaves before being seen. Skipped with no free slot today.
   */
  const lapsedFollowUp = async (who: NewPatient): Promise<{ p: Registered; followUpId: string }> => {
    await signInAs(page, "front_desk");
    const p = await registerPatient(page, who);
    const booked = await bookWalkIn(page, p.id, DEPARTMENT);

    await signInAs(page, "doctor");
    await openConsultation(page, p.uhid, DEPARTMENT);
    const form = noteForm(page);
    await form.locator('[name="f_chief_complaint"]').fill("Fasting sugar high on home readings for a month.");
    await form.locator('[name="f_provisional_diagnosis"]').fill("Type 2 diabetes mellitus, poorly controlled.");
    await fillRemainingRequired(form, "Fasting sugar high on home readings for a month.");
    await signNote(page, doctor);
    const followUpId = await recordFollowUp(page, "7", instructions);

    await signInAs(page, "front_desk");
    const today = isoDay(new Date());
    await page.goto(
      `/appointments/new?date=${today}&consultantId=${booked.consultantId}&patientId=${p.id}&followUpId=${followUpId}`
    );
    await expect(page.getByText("Booking a follow-up")).toBeVisible();
    const free = page.locator('input[name="slot"]:not([disabled])');
    test.skip((await free.count()) === 0, "the consultant has no free slot left today");
    await free.last().locator("xpath=..").click();
    await page.getByRole("button", { name: "Book Slot" }).click();
    await page.waitForURL(/\/appointments\?.*booked=\d+/);
    const appointmentId = new URL(page.url()).searchParams.get("booked") ?? "";
    await page.goto(`/appointments/${appointmentId}`);
    await chooseArrivalPayer(page);
    await page.getByRole("button", { name: "Mark Arrived", exact: true }).click();
    await expect(page.getByText(/^Arrival recorded\. The patient has joined today/).first()).toBeVisible();

    await page.goto("/opd");
    await pageShown(page);
    const visit = rowFor(page, p.uhid).filter({ has: page.locator("[data-close-visit]") });
    await expect(visit).toHaveCount(1);
    await closeFromRow(visit, "Declined to wait");
    await expectToast(page, "Visit closed as Left Without Being Seen. It has left the queues.");
    return { p, followUpId };
  };

  const { p, followUpId } = await lapsedFollowUp(
    person("Kavitha Ramachandran", "Female", "58", "85", "11, Law College Road, Erandwane, Pune 411004")
  );
  const followUpLink = page.locator(`a[href="/follow-ups/${followUpId}"]`);

  await test.step("the follow-up is lapsed: on the Upcoming to-book tab, not on Booked, and not called Attended", async () => {
    await page.goto(`/follow-ups/${followUpId}`);
    await expect(page.getByRole("link", { name: "Book Again" })).toBeVisible();
    await expect(page.getByText("Not seen, book again").first()).toBeVisible();
    // What happened, in place of a green Attended: the review never took place.
    await expect(status()).toContainText("Arrived, not seen");
    await expect(status()).not.toContainText("Attended");
    await expect(panel(page, "Outcome")).toContainText("Arrived, not seen");
    await expect(panel(page, "Outcome")).not.toContainText("Attended");
    // Open again, so it can be cancelled as well as booked.
    await expect(panel(page, "Cancel Follow-up")).toBeVisible();

    await page.goto(`/follow-ups?view=booked&q=${encodeURIComponent(p.uhid)}`);
    await pageShown(page);
    await expect(followUpLink).toHaveCount(0);

    // A 7-day review is due a week from today: the Upcoming tab lists it with its Book link, and counts it.
    await page.goto(`/follow-ups?view=upcoming&q=${encodeURIComponent(p.uhid)}`);
    await pageShown(page);
    const upcoming = page.getByRole("navigation", { name: "Follow-up tabs" }).getByRole("link", { name: /^Upcoming/ });
    await expect(upcoming).toHaveAttribute("aria-current", "page");
    await expect(upcoming).toHaveText(/^Upcoming\s*1$/);
    const row = page.getByRole("row").filter({ has: followUpLink });
    await expect(row.getByRole("link", { name: /^Book appointment for/ })).toBeVisible();
  });

  await test.step("booked again: the same follow-up, Attended back to Booked, the closed visit and reason on its history", async () => {
    await page.goto(`/follow-ups/${followUpId}`);
    await page.getByRole("link", { name: "Book Again" }).click();
    await page.waitForURL(new RegExp(`/appointments/new\\?.*followUpId=${followUpId}`));
    await expect(page.getByText("Its last appointment did not take place.", { exact: false })).toBeVisible();
    const slots = page.locator('input[name="slot"]:not([disabled])');
    test.skip((await slots.count()) === 0, "the consultant has no free slot on the follow-up's due day");
    await slots.last().locator("xpath=..").click();
    await page.getByRole("button", { name: "Book Slot" }).click();
    await page.waitForURL(/\/appointments\?.*booked=\d+/);
    await expect(page.getByText(/^Follow-up booked for /).first()).toBeVisible();

    await page.goto(`/follow-ups/${followUpId}`);
    const history = panel(page, "History");
    await expect(history).toContainText("Previous visit closed without a consultation");
    await expect(history).toContainText(`the ${DEPARTMENT} visit of`);
    await expect(history).toContainText("closed as Left Without Being Seen (Declined to wait)");
    await expect(history).toContainText(/Attended\s*to\s*Booked/);
    await expect(status()).toContainText("Booked");
    await expect(page.getByRole("link", { name: "Book Again" })).toHaveCount(0);
    await expect(page.getByText("Not seen, book again")).toHaveCount(0);
  });

  await test.step("another lapsed follow-up is cancelled from the to-book list, with its reason", async () => {
    const { p: other, followUpId: otherId } = await lapsedFollowUp(
      person("Shobha Narayanan", "Female", "63", "86", "5, Karve Road, Kothrud, Pune 411038")
    );
    const otherLink = page.locator(`a[href="/follow-ups/${otherId}"]`);
    await page.goto(`/follow-ups?view=upcoming&q=${encodeURIComponent(other.uhid)}`);
    const row = page.getByRole("row").filter({ has: otherLink });
    await expect(row.getByRole("link", { name: /^Book appointment for/ })).toBeVisible();
    await row.getByRole("link", { name: /^Cancel follow-up for/ }).click();
    await page.waitForURL(new RegExp(`/follow-ups/${otherId}(#|$)`));

    const cancel = panel(page, "Cancel Follow-up");
    await cancel.getByLabel("Reason for cancelling").fill("Patient reviewed at another visit");
    await cancel.getByRole("button", { name: "Cancel Follow-up" }).click();
    await expectToast(page, "Follow-up cancelled.");
    await expect(status()).toContainText("Cancelled");
    await expect(panel(page, "Outcome")).toContainText("Patient reviewed at another visit");
    await expect(page.getByRole("link", { name: "Book Again" })).toHaveCount(0);
    await expect(panel(page, "Cancel Follow-up")).toHaveCount(0);

    // Off the to-book list; on All, cancelled.
    await page.goto(`/follow-ups?view=upcoming&q=${encodeURIComponent(other.uhid)}`);
    await pageShown(page);
    await expect(otherLink).toHaveCount(0);
    await page.goto(`/follow-ups?view=all&q=${encodeURIComponent(other.uhid)}`);
    await expect(page.getByRole("row").filter({ has: otherLink })).toContainText("Cancelled");
  });
});
