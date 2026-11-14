import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { fillRemainingRequired, pageShown, panel, rx, startDischarge } from "./support/ui";
import {
  RUN,
  bookLatestFreeSlot,
  bookWalkIn,
  daysFromNow,
  isoDay,
  loginName,
  noteForm,
  openConsultation,
  registerPatient,
  signInAs,
  type NewPatient,
  type Registered,
} from "./support/journey";
import { freshPassword } from "./support/passwords";
import { secondLogin } from "./support/second-login";
import { SHIFTS } from "../src/lib/constants";
import type { Role } from "../src/lib/access";

/**
 * Races and stale forms (verification of 16 Oct, packages contention and
 * duplicate-submit). Each check sends the same server action from two signed-in
 * sessions at the same moment (two doctors are two doctor logins: the
 * administrator authors no clinical record, D-09), a few times over with the start of one side held
 * back by a few milliseconds, and asserts exactly one success, a clean refusal
 * (a redirect with its message, never an error page) and a consistent record:
 *
 *  1. GAP-033 / C-OT-3: one patient's two fit cases, with two surgeons, are
 *     scheduled into OT 1 (09:00, 120 min) and OT 2 (09:30, 60 min) at once:
 *     one is scheduled, the other refused naming it; a reschedule into an
 *     overlap with the patient's other case is refused the same way; the same
 *     reschedule sent twice at once moves the case once (NEW-009).
 *  2. GAP-126 / C-DIS-1: two doctors discharge one stay with different
 *     summaries at once: one discharge and its summary; the other doctor is
 *     told who discharged it and when, and nothing of theirs is written (as is
 *     a discharge form sent after the discharge; the doctor who discharged,
 *     sending another, is told it is already done and taken to the summary).
 *     From the chart, the refused doctor's typed summary stays in their
 *     drafts; the discharger's draft is spent.
 *  2b. GAP-125 / C-NUR-1: a nurse charts a note and vitals while the doctor
 *     discharges the stay: each is either recorded before the discharge or
 *     refused, never after it.
 *  3. GAP-142 / C-ADM-4: a reservation moved to a bed taken a moment earlier
 *     (from a stale page, and racing the admission) is refused and the original
 *     reservation stays exactly as it was.
 *  4. NEW-006 / DS-66: two administrators create the same login at once: one
 *     saved, the other told the username is taken, never an HTTP 500.
 *  5. NEW-009 / DS-06: the same appointment reschedule sent from two desks at
 *     once moves it once; the other desk is told it is already there, not of a
 *     clash with itself.
 *
 * Requests are posted the way a form without JavaScript posts them (the
 * `$ACTION_ID_<id>` field read off the form as served), through each session's
 * own cookies, so the server decides and each answer carries its own redirect
 * and message.
 *
 * WRITES DATA (about fifteen patients with OPD visits, admissions and
 * discharges, every bed it took given back vacant at the end; surgery cases on
 * days months ahead with nothing else booked, cancelled at the end; one
 * appointment; three logins, created disabled, and a second doctor login for
 * each test that needs two doctors, disabled at its end): run it against a disposable
 * server.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";

/* ── Sessions and posts ──────────────────────────────────────────────────── */

/** A second (third, ...) member of staff: their own browser context, signed in. */
async function session(browser: Browser, role: Role): Promise<Page> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await context.newPage();
  await signInAs(page, role);
  return page;
}

async function closeAll(pages: Page[]) {
  for (const p of pages) await p.context().close();
}

type Answer = { status: number; to: string; flash: string; tone: string };

const actionFields = new Map<string, string>();

/** A form's `$ACTION_ID_<id>` field, read once off the page that serves it. */
async function actionOf(page: Page, name: string, url: string, form: (p: Page) => Locator): Promise<string> {
  const known = actionFields.get(name);
  if (known) return known;
  await page.goto(url);
  await pageShown(page);
  const field = await form(page).locator('input[type="hidden"][name^="$ACTION_ID_"]').first().getAttribute("name");
  expect(field, `the ${name} form on ${url}`).toBeTruthy();
  actionFields.set(name, field!);
  return field!;
}

/** The flash message a response sets, decoded. */
function flashOf(setCookies: string[]): { message: string; tone: string } | null {
  for (const c of setCookies) {
    const m = /^rf_flash=([^;]*)/.exec(c);
    if (!m?.[1]) continue;
    let v = m[1];
    for (let i = 0; i < 4 && v.startsWith("%"); i++) v = decodeURIComponent(v);
    try {
      const j = JSON.parse(v) as { message: string; tone?: string };
      return { message: j.message, tone: j.tone ?? "success" };
    } catch {
      return null;
    }
  }
  return null;
}

/** Post one server action from this session, as a form without JavaScript would; the redirect is not followed. */
async function post(page: Page, path: string, action: string, fields: Record<string, string | number>): Promise<Answer> {
  const origin = new URL(test.info().project.use.baseURL ?? "").origin;
  const multipart: Record<string, string> = { [action]: "" };
  for (const [k, v] of Object.entries(fields)) multipart[k] = String(v);
  const r = await page.context().request.post(path, {
    multipart,
    maxRedirects: 0,
    failOnStatusCode: false,
    timeout: 90_000,
    headers: { origin, accept: "text/html" },
  });
  const headers = r.headersArray();
  const location = headers.find((h) => h.name.toLowerCase() === "location")?.value ?? "";
  const flash = flashOf(headers.filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value));
  // The message was read off this response; keep it from toasting on the next page.
  await page.context().clearCookies({ name: "rf_flash" });
  return { status: r.status(), to: location.replace(origin, ""), flash: flash?.message ?? "", tone: flash?.tone ?? "" };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Start a request `ms` milliseconds late, so both orderings of a race occur over the iterations. */
async function after<T>(ms: number, send: () => Promise<T>): Promise<T> {
  if (ms > 0) await sleep(ms);
  return send();
}

const seen = (a: Answer) => `${a.status} ${a.to} "${a.flash}"`;

/** Which side won each race, kept on the test's report (annotations), so both orderings can be seen to occur. */
function record(description: string) {
  test.info().annotations.push({ type: "race", description });
}

/* ── People, visits and beds ─────────────────────────────────────────────── */

const PEOPLE: [string, NewPatient["sex"]][] = [
  ["Saravanan Pillai", "Male"],
  ["Revathi Krishnan", "Female"],
  ["Murugesan Arumugam", "Male"],
  ["Deepa Venkatesan", "Female"],
  ["Anand Subramani", "Male"],
  ["Malathi Rajendran", "Female"],
  ["Senthil Nathan", "Male"],
  ["Bhuvana Raghavan", "Female"],
  ["Prakash Natarajan", "Male"],
  ["Gayathri Sundar", "Female"],
  ["Ilango Shanmugam", "Male"],
  ["Kavitha Balaji", "Female"],
];
let serial = 0;

/** A new patient for this run: a fresh mobile number, so no duplicate warning. */
function person(): NewPatient {
  serial++;
  const [name, sex] = PEOPLE[serial % PEOPLE.length];
  return {
    name: `${name} ${RUN.slice(-4)}${serial}`,
    age: String(38 + serial),
    sex,
    phone: `${60 + serial}${RUN}`,
    address: `${serial}, Vellalar Street, Mylapore, Chennai 600004`,
  };
}

/** A new patient's General Medicine visit today, advised admission by the doctor (on `page`). */
async function advisedVisit(page: Page): Promise<{ patient: Registered; encounterId: string }> {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, person());
  await bookWalkIn(page, patient.id, DEPARTMENT);
  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  await fillRemainingRequired(noteForm(page), "Admit for observation and intravenous antibiotics.");
  await page.getByRole("button", { name: "Advise Admission" }).click();
  await page.waitForURL(/\/doctor$/);
  return { patient, encounterId };
}

/** The vacant beds on the board, by id. */
async function vacantBeds(page: Page): Promise<string[]> {
  await page.goto("/beds");
  await pageShown(page);
  const hrefs = await page
    .locator('a[href^="/beds/"][title$=" · Vacant"]')
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  return hrefs.map((h) => h.match(/^\/beds\/(\d+)$/)?.[1] ?? "").filter(Boolean);
}

/**
 * At least `want` vacant beds: beds left in Cleaning by earlier discharges are
 * turned round the way housekeeping does, through Mark Clean & Ready.
 */
async function ensureVacantBeds(page: Page, want: number): Promise<void> {
  for (let i = 0; i < 30; i++) {
    if ((await vacantBeds(page)).length >= want) return;
    const cleaning = page.locator('a[href^="/beds/"][title*=" · Cleaning"]').first();
    if ((await cleaning.count()) === 0) break;
    await turnRound(page, (await cleaning.getAttribute("href"))!.replace(/^\/beds\//, ""));
  }
  expect((await vacantBeds(page)).length, `${want} vacant beds on the board`).toBeGreaterThanOrEqual(want);
}

/**
 * Housekeeping turns a bed round once its patient has left (Mark Clean &
 * Ready). The discharge tests do this for every bed they free, so a run leaves
 * the ward with as many vacant beds as it found.
 */
async function turnRound(page: Page, bedId: string): Promise<void> {
  await page.goto(`/beds/${bedId}`);
  await pageShown(page);
  await page.getByRole("button", { name: /Mark Clean/ }).click();
  await expect(page.getByText("Bed cleaned and ready for the next admission.")).toBeVisible();
}

/** A bed's number ("G-03"), off its own page ("General Ward · G-03"). */
async function bedNumber(page: Page, bedId: string): Promise<string> {
  await page.goto(`/beds/${bedId}`);
  await pageShown(page);
  const title = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  return title.split(" · ").pop()!;
}

/** Admit an advised visit into a bed, as the front desk (`desk`). */
async function admit(desk: Page, encounterId: string, bedId: string): Promise<Answer> {
  const action = await actionOf(desk, "admitPatient", `/admissions/${encounterId}/admit`, (p) =>
    p.locator("form").filter({ has: p.getByRole("button", { name: "Confirm Admission" }) })
  );
  return post(desk, `/admissions/${encounterId}/admit`, action, {
    encounterId,
    bedId,
    admissionType: "Planned",
    attendantName: "Murali Krishnan",
    attendantPhone: "9840012345",
    advanceAmount: 0,
    admittedAt: "",
  });
}

/** The stay's admission id, off the nurse's ward list. */
async function admissionOf(nurse: Page, uhid: string): Promise<string> {
  await nurse.goto("/nurse/inpatients");
  await pageShown(nurse);
  const href = await nurse
    .getByRole("row")
    .filter({ hasText: uhid })
    .locator('a[href^="/nurse/inpatients/"]')
    .first()
    .getAttribute("href");
  const id = href?.match(/\/nurse\/inpatients\/(\d+)$/)?.[1] ?? "";
  expect(id, `${uhid} on the ward list`).not.toBe("");
  return id;
}

/** A `<time>` element's instant, in ms. */
async function instant(time: Locator): Promise<number> {
  const at = Date.parse((await time.first().getAttribute("datetime")) ?? "");
  expect(Number.isNaN(at), "a machine-readable time").toBe(false);
  return at;
}

/* ── 1 · One patient, one theatre at a time (GAP-033) ────────────────────── */

test("GAP-033: one patient's overlapping cases in two theatres: one scheduled, the other refused naming it; a reschedule into the overlap too", async ({
  page,
  browser,
}) => {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, person());
  const doctor = await session(browser, "doctor");
  // The second doctor: the administrator schedules no surgery (D-09).
  const colleague = await secondLogin(browser, "doctor", "Dr. Harish Venkataraman", "race.dr");
  const peer = colleague.page;
  /** Every case this test plans: cancelled at the end, so a later run's days are free again. */
  const planned: string[] = [];
  let cancel = "";
  try {
    // Two surgeons of two specialties that perform surgery, as the plan form offers them.
    await doctor.goto(`/surgeries/new?patientId=${patient.id}`);
    await pageShown(doctor);
    const surgeons = (
      await doctor
        .locator('select[name="surgeonId"] option')
        .evaluateAll((os) => os.map((o) => ({ value: (o as HTMLOptionElement).value, label: (o.textContent ?? "").trim() })))
    ).filter((o) => o.value);
    const specialtyOf = (label: string) => label.split(" · ")[1] ?? "";
    const first = surgeons[0];
    const second = surgeons.find((s) => specialtyOf(s.label) !== specialtyOf(first?.label ?? ""));
    expect(first && second, "surgeons of two specialties that perform surgery").toBeTruthy();

    const plan = await actionOf(doctor, "planSurgery", `/surgeries/new?patientId=${patient.id}`, (p) =>
      p.locator("form").filter({ has: p.locator('input[name="procedureName"]') })
    );
    /** A case for this patient: planned, sent for review and recorded fit. */
    const fitCase = async (surgeonId: string, procedure: string): Promise<string> => {
      const created = await post(doctor, `/surgeries/new?patientId=${patient.id}`, plan, {
        patientId: patient.id,
        surgeonId,
        procedureName: procedure,
        encounterId: "",
        anaesthesia: "",
        notes: "",
        tentativeDate: "",
        preferredTheatre: "",
      });
      const id = created.to.match(/^\/surgeries\/(\d+)$/)?.[1] ?? "";
      expect(id, `${procedure} planned (${seen(created)})`).not.toBe("");
      planned.push(id);
      cancel ||= await actionOf(doctor, "cancelSurgery", `/surgeries/${id}`, (p) =>
        p.locator("form").filter({ has: p.getByRole("button", { name: "Cancel Surgery" }) })
      );
      const review = await actionOf(doctor, "sendSurgeryForReview", `/surgeries/${id}`, (p) =>
        p.locator("form").filter({ has: p.getByRole("button", { name: "Send for Review" }) })
      );
      expect((await post(doctor, `/surgeries/${id}`, review, { surgeryId: id })).flash).toMatch(/^Sent for review\./);
      const decide = await actionOf(doctor, "recordSurgeryDecision", `/surgeries/${id}`, (p) =>
        p.locator("form").filter({ has: p.getByRole("button", { name: "Record Decision" }) })
      );
      const fit = await post(doctor, `/surgeries/${id}`, decide, {
        surgeryId: id,
        decision: "fit",
        decisionNotes: "Fit for surgery after pre-anaesthetic review; haemoglobin 12.4 g/dL.",
      });
      expect(fit.flash).toMatch(/^Recorded: fit for surgery\./);
      return id;
    };

    /** A day months ahead with no scheduled case at all (so the only clash possible is the one under test). */
    let nextDay = 60 + Math.floor(Math.random() * 240);
    const freeDay = async (): Promise<string> => {
      for (let tries = 0; tries < 20; tries++) {
        const day = isoDay(daysFromNow(nextDay++));
        await doctor.goto(`/surgeries?tab=scheduled&from=${day}&to=${day}`);
        await pageShown(doctor);
        const cases = await doctor
          .locator('a[href^="/surgeries/"]')
          .evaluateAll((as) => as.filter((a) => /^\/surgeries\/\d+$/.test(a.getAttribute("href") ?? "")).length);
        if (cases === 0) return day;
      }
      throw new Error("no day without scheduled surgery in the next twenty tried");
    };

    let last = { day: "", winner: "", loser: "", winnerProcedure: "" };
    for (const [i, offset] of [0, 80, 160].entries()) {
      const procedures = [`Arthroscopic meniscal repair, right knee (${RUN}-${i})`, `Diagnostic laparoscopy (${RUN}-${i})`];
      const a = await fitCase(first.value, procedures[0]);
      const b = await fitCase(second!.value, procedures[1]);
      const schedule = await actionOf(doctor, "scheduleSurgery", `/surgeries/${a}`, (p) =>
        p.locator("form").filter({ has: p.getByRole("button", { name: "Schedule Surgery" }) })
      );
      const day = await freeDay();
      const [ra, rb] = await Promise.all([
        after(i % 2 ? offset : 0, () =>
          post(doctor, `/surgeries/${a}`, schedule, { surgeryId: a, scheduledAt: `${day}T09:00`, theatre: "OT 1", durationMinutes: 120 })
        ),
        after(i % 2 ? 0 : offset, () =>
          post(peer, `/surgeries/${b}`, schedule, { surgeryId: b, scheduledAt: `${day}T09:30`, theatre: "OT 2", durationMinutes: 60 })
        ),
      ]);
      expect([ra.status, rb.status], `iteration ${i}: both answered with a redirect`).toEqual([303, 303]);
      const won = [ra, rb].filter((r) => /^Surgery scheduled in /.test(r.flash));
      expect(won, `iteration ${i}: exactly one of the patient's overlapping cases is scheduled (${seen(ra)} | ${seen(rb)})`).toHaveLength(1);
      const [winner, loser, refused, winnerProcedure] = won[0] === ra ? [a, b, rb, procedures[0]] : [b, a, ra, procedures[1]];
      expect(refused.to, "the refused case is sent back naming the other").toContain(`clash=${winner}`);

      // The refused case names the patient's other case and is still waiting to be scheduled.
      await doctor.goto(refused.to);
      const alert = doctor.getByRole("alert").filter({ hasText: "This patient is already scheduled for another surgery at that time." });
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(winnerProcedure);
      await expect(alert).toContainText("Not scheduled.");
      await expect(doctor.getByRole("button", { name: "Schedule Surgery" })).toBeVisible();
      record(`schedule ${i}: the ${winner === a ? "OT 1 case (doctor)" : "OT 2 case (second doctor)"} was scheduled, the other refused`);
      last = { day, winner, loser, winnerProcedure };
    }

    // Rescheduling: the refused case goes in at 14:00 in the Minor OT, then is
    // moved to 10:00 there, overlapping the patient's other case (another
    // theatre, another surgeon): refused naming it, and it stays at 14:00.
    const schedule = actionFields.get("scheduleSurgery")!;
    const placed = await post(doctor, `/surgeries/${last.loser}`, schedule, {
      surgeryId: last.loser,
      scheduledAt: `${last.day}T14:00`,
      theatre: "Minor OT",
      durationMinutes: 60,
    });
    expect(placed.flash, seen(placed)).toMatch(/^Surgery scheduled in Minor OT/);
    const reschedule = await actionOf(doctor, "rescheduleSurgery", `/surgeries/${last.loser}`, (p) =>
      p.locator("form").filter({ has: p.getByRole("button", { name: "Reschedule Surgery" }) })
    );
    const overlap = await post(doctor, `/surgeries/${last.loser}`, reschedule, {
      surgeryId: last.loser,
      scheduledAt: `${last.day}T10:00`,
      theatre: "Minor OT",
      durationMinutes: 30,
      reason: "Theatre list reordered",
    });
    expect(overlap.status).toBe(303);
    expect(overlap.flash, "no move announced").not.toMatch(/^Surgery moved/);
    expect(overlap.to).toContain(`clash=${last.winner}`);
    await doctor.goto(overlap.to);
    const alert = doctor.getByRole("alert").filter({ hasText: "This patient is already scheduled for another surgery at that time." });
    await expect(alert).toContainText("Not rescheduled.");
    await expect(alert).toContainText(last.winnerProcedure);
    await expect(panel(doctor, "Status History").getByText("Rescheduled", { exact: true })).toHaveCount(0);

    // NEW-009: the same reschedule sent from two sessions at once moves the case once.
    for (const [i, hour] of [15, 16].entries()) {
      const fields = {
        surgeryId: last.loser,
        scheduledAt: `${last.day}T${hour}:00`,
        theatre: "Minor OT",
        durationMinutes: 60,
        reason: "Anaesthetist available later in the day",
      };
      const [r1, r2] = await Promise.all([
        post(doctor, `/surgeries/${last.loser}`, reschedule, fields),
        post(peer, `/surgeries/${last.loser}`, reschedule, fields),
      ]);
      expect([r1.status, r2.status]).toEqual([303, 303]);
      const moved = [r1, r2].filter((r) => /^Surgery moved to /.test(r.flash));
      expect(moved, `reschedule ${i}: moved once (${seen(r1)} | ${seen(r2)})`).toHaveLength(1);
      const other = moved[0] === r1 ? r2 : r1;
      expect(other.flash, "the second is told it is already done").toMatch(/^Already rescheduled to that slot/);
      expect(other.tone).toBe("info");
      await doctor.goto(`/surgeries/${last.loser}`);
      await pageShown(doctor);
      await expect(panel(doctor, "Status History").getByText("Rescheduled", { exact: true })).toHaveCount(i + 1);
    }
  } finally {
    // Cancelled, as surgery.spec.ts ends, so these bookings never meet a later run's.
    for (const id of cancel ? planned : []) {
      await post(doctor, `/surgeries/${id}`, cancel, { surgeryId: id, reason: "Patient asked to postpone the surgery" });
    }
    await colleague.retire();
    await closeAll([doctor, peer]);
  }
});

/* ── 2 · Two discharges of one stay (GAP-126) ────────────────────────────── */

/** A new patient admitted into a vacant bed: the bed, the stay's doctor's chart and ward chart. */
async function admittedStay(page: Page, desk: Page, nurse: Page) {
  const { patient, encounterId } = await advisedVisit(page);
  await ensureVacantBeds(desk, 1);
  const [bedId] = await vacantBeds(desk);
  const admitted = await admit(desk, encounterId, bedId);
  expect(admitted.to, seen(admitted)).toBe(`/beds?admitted=${bedId}`);
  const admissionId = await admissionOf(nurse, patient.uhid);
  return { bedId, admissionId, encounterId, chart: `/doctor/inpatients/${admissionId}`, ward: `/nurse/inpatients/${admissionId}` };
}

/** The discharge form's fields, a summary tagged so it can be found (or not) on the chart. */
function dischargeForm(admissionId: string, tag: string) {
  return {
    admissionId,
    dischargeType: "Routine Discharge",
    f_diagnosis: `Community-acquired pneumonia, resolved ${tag}`,
    f_course_in_hospital: "Treated with intravenous antibiotics; afebrile for 48 hours before discharge.",
  };
}

/** The discharge time shown on the doctor's chart, in ms. */
async function dischargedAtOn(doctor: Page, chart: string): Promise<number> {
  await doctor.goto(chart);
  await pageShown(doctor);
  return instant(doctor.locator('xpath=//div[div[normalize-space(.)="Discharged"]]//time'));
}

test("GAP-126: two doctors discharge one stay at once: one discharge; the other told who discharged it and when, nothing of theirs written", async ({
  page,
  browser,
}) => {
  const doctorName = await loginName(page, "doctor");
  const doctor = await session(browser, "doctor");
  // The second doctor: a doctor login of its own (the administrator discharges no one, D-09).
  const colleague = await secondLogin(browser, "doctor", "Dr. Kavya Ramanathan", "race.dr");
  const peer = colleague.page;
  const names = { doctor: doctorName, colleague: colleague.name };
  const nurse = await session(browser, "nurse");
  const desk = await session(browser, "front_desk");
  try {
    for (const [i, offset] of [0, 40, 80].entries()) {
      const { bedId, admissionId, encounterId, chart } = await admittedStay(page, desk, nurse);
      const discharge = await actionOf(doctor, "dischargePatient", chart, (p) =>
        p.locator("form").filter({ has: p.locator('select[name="dischargeType"]') })
      );
      const tag = (who: string) => `(${who} ${RUN}-${i})`;
      const [byDoctor, byColleague] = await Promise.all([
        after(i % 2 ? offset : 0, () => post(doctor, chart, discharge, dischargeForm(admissionId, tag("first")))),
        after(i % 2 ? 0 : offset, () => post(peer, chart, discharge, dischargeForm(admissionId, tag("second")))),
      ]);
      expect([byDoctor.status, byColleague.status], `iteration ${i}: both answered with a redirect, never an error page`).toEqual([303, 303]);

      // One discharge; the other doctor is told who discharged and when, on the chart.
      const discharged = [byDoctor, byColleague].filter((r) => r.flash.startsWith("Patient discharged"));
      expect(discharged, `iteration ${i}: exactly one discharge (${seen(byDoctor)} | ${seen(byColleague)})`).toHaveLength(1);
      const doctorWon = discharged[0] === byDoctor;
      const lost = doctorWon ? byColleague : byDoctor;
      const at = await dischargedAtOn(doctor, chart);
      const when = await doctor.locator('xpath=//div[div[normalize-space(.)="Discharged"]]//time').first().innerText();
      expect(lost.flash, "the second doctor is told who discharged the patient, and when").toBe(
        `Not discharged. ${doctorWon ? names.doctor : names.colleague} already discharged this patient on ${when}. ` +
          "Their discharge summary is on record; nothing you entered was saved."
      );
      expect(when, "the discharge time, as the chart shows it").not.toBe("");
      expect(lost.tone).toBe("error");
      expect(lost.to).toBe(chart);

      // One summary on the chart: the winner's. Nothing of the other's was written.
      await expect(doctor.getByRole("heading", { name: "Discharge Summary", exact: true }), "one discharge summary").toHaveCount(1);
      await expect(doctor.getByText(tag(doctorWon ? "first" : "second"))).toHaveCount(1);
      await expect(doctor.getByText(tag(doctorWon ? "second" : "first")), "the second summary is not kept").toHaveCount(0);
      expect(at).toBeGreaterThan(0);
      record(`discharge ${i}: discharged by the ${doctorWon ? "doctor" : "second doctor"}, the other refused`);

      if (i === 2) {
        // Discharge forms drawn before the discharge and sent after it, by both
        // doctors: nothing written. The one who discharged is told so (info)
        // and taken to the summary they signed; the other is refused, as above.
        const [winner, loser] = doctorWon ? [doctor, peer] : [peer, doctor];
        const own = await post(winner, chart, discharge, dischargeForm(admissionId, tag("stale, own")));
        expect(own.status).toBe(303);
        expect(own.flash, seen(own)).toBe(
          `Already discharged. You discharged this patient on ${when}; that summary is on record and nothing more was saved.`
        );
        expect(own.tone).toBe("info");
        expect(own.to, "to the summary they signed").toBe(`/print/discharge-summary/${encounterId}`);
        const other = await post(loser, chart, discharge, dischargeForm(admissionId, tag("stale, other")));
        expect(other.status).toBe(303);
        expect(other.flash, seen(other)).toBe(
          `Not discharged. ${doctorWon ? names.doctor : names.colleague} already discharged this patient on ${when}. ` +
            "Their discharge summary is on record; nothing you entered was saved."
        );
        expect(other.tone).toBe("error");
        expect(other.to).toBe(chart);
        await doctor.goto(chart);
        await pageShown(doctor);
        await expect(doctor.getByRole("heading", { name: "Discharge Summary", exact: true })).toHaveCount(1);
        await expect(doctor.getByText(/\(stale, (own|other) /)).toHaveCount(0);
      }
      await turnRound(desk, bedId);
    }
  } finally {
    await colleague.retire();
    await closeAll([doctor, peer, nurse, desk]);
  }
});

/** The discharge drafts this browser tab holds for the stay, by key ("discharge-<user>-<admission>"). */
async function dischargeDrafts(p: Page, admissionId: string): Promise<Record<string, string>> {
  return p.evaluate((id) => {
    const out: Record<string, string> = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i) ?? "";
      if (/^rfhms-note-draft:discharge-\d+-(\d+)$/.exec(key)?.[1] === id) out[key] = sessionStorage.getItem(key) ?? "";
    }
    return out;
  }, admissionId);
}

/** Type a discharge summary into the chart's discharge form, and wait until it is kept as a draft. */
async function typeDischarge(p: Page, chart: string, admissionId: string, text: string): Promise<Locator> {
  await p.goto(chart);
  await pageShown(p);
  // The form sits behind "Start discharge" (D-43).
  await startDischarge(p);
  const form = p.locator("form").filter({ has: p.locator('select[name="dischargeType"]') });
  await form.locator('select[name="dischargeType"]').selectOption("Routine Discharge");
  await fillRemainingRequired(form, text);
  // The draft keeper listens once the page is interactive; text typed before
  // that is kept on the next input, so one is sent until the draft holds it.
  await expect
    .poll(async () => {
      await form.evaluate((f) => f.dispatchEvent(new Event("input", { bubbles: true })));
      return Object.values(await dischargeDrafts(p, admissionId)).join();
    })
    .toContain(text);
  return form;
}

test("GAP-126: of two doctors discharging from the chart at once, the one refused keeps the summary they typed; the discharger's draft is spent", async ({
  page,
  browser,
}) => {
  const doctor = await session(browser, "doctor");
  // The second doctor: a doctor login of its own (the administrator discharges no one, D-09).
  const colleague = await secondLogin(browser, "doctor", "Dr. Kavya Ramanathan", "race.dr");
  const peer = colleague.page;
  const nurse = await session(browser, "nurse");
  const desk = await session(browser, "front_desk");
  try {
    const { bedId, admissionId, encounterId, chart } = await admittedStay(page, desk, nurse);
    const theirs = `Recovered well; reviewed by the second doctor (${RUN}).`;
    const mine = `Afebrile for 48 hours; home on oral antibiotics (${RUN}).`;
    // Each tab holds its own typed summary as a draft.
    const otherForm = await typeDischarge(peer, chart, admissionId, theirs);
    const doctorForm = await typeDischarge(doctor, chart, admissionId, mine);

    // The second doctor completes the discharge first: the summary to print.
    await otherForm.getByRole("button", { name: /Complete Discharge/ }).click();
    await peer.waitForURL(new RegExp(`/print/discharge-summary/${encounterId}$`));
    // The doctor's form, drawn before it, is refused on the chart.
    await doctorForm.getByRole("button", { name: /Complete Discharge/ }).click();
    await expect(doctor.getByText(`Not discharged. ${colleague.name} already discharged this patient on`).first()).toBeVisible();
    expect(new URL(doctor.url()).pathname).toBe(chart);
    await expect(doctor.getByRole("heading", { name: "Discharge Summary", exact: true })).toHaveCount(1);
    await expect(doctor.getByText(mine)).toHaveCount(0);

    // The discharged chart leaves the refused doctor's typed summary in their drafts...
    await doctor.reload();
    await pageShown(doctor);
    await expect(doctor.getByText(theirs).first()).toBeVisible();
    expect(Object.values(await dischargeDrafts(doctor, admissionId)).join(), "the refused doctor's summary is kept").toContain(mine);
    // ...and clears the discharger's, whose summary is on record.
    await peer.goto(chart);
    await pageShown(peer);
    await expect(peer.getByText(theirs).first()).toBeVisible();
    await expect.poll(async () => Object.keys(await dischargeDrafts(peer, admissionId)).length, { message: "the discharger's draft is spent" }).toBe(0);
    await turnRound(desk, bedId);
  } finally {
    await colleague.retire();
    await closeAll([doctor, peer, nurse, desk]);
  }
});

/* ── 2b · The ward chart while the stay is discharged (GAP-125) ──────────── */

test("GAP-125: a nurse charts a note and vitals while the doctor discharges: each lands before the discharge or is refused, never after it", async ({
  page,
  browser,
}) => {
  const doctor = await session(browser, "doctor");
  const nurse = await session(browser, "nurse");
  const desk = await session(browser, "front_desk");
  const closed = "This patient has been discharged. The ward chart is closed to new entries.";
  try {
    // The note and the vitals go out this long after the discharge, so over the
    // iterations they land before, during and after it.
    const OFFSETS = [0, 100, 200, 300, 450];
    for (const [i, offset] of OFFSETS.entries()) {
      const { bedId, admissionId, chart, ward } = await admittedStay(page, desk, nurse);
      const discharge = await actionOf(doctor, "dischargePatient", chart, (p) =>
        p.locator("form").filter({ has: p.locator('select[name="dischargeType"]') })
      );
      const addNote = await actionOf(nurse, "addNursingNote", ward, (p) =>
        p.locator("form").filter({ has: p.locator('[name="note"]') })
      );
      const addVitals = await actionOf(nurse, "addWardVitals", ward, (p) =>
        p.locator("form").filter({ has: p.locator('input[name="bp"]') })
      );
      const tag = `(ward ${RUN}-${i})`;
      const noteText = `Comfortable on room air, walking to the washroom with help ${tag}`;
      const bp = `${120 + i}/${80 + i}`;
      const [discharged, charted, reading] = await Promise.all([
        post(doctor, chart, discharge, dischargeForm(admissionId, tag)),
        after(offset, () => post(nurse, ward, addNote, { admissionId, shift: SHIFTS[0], note: noteText })),
        after(offset + 40, () => post(nurse, ward, addVitals, { admissionId, bp, pulse: String(72 + i), temp: "", spo2: "98", weight: "" })),
      ]);
      for (const r of [discharged, charted, reading]) {
        expect(r.status, `iteration ${i}: every request answered with a redirect (${seen(r)})`).toBe(303);
      }
      expect(discharged.flash, seen(discharged)).toMatch(/^Patient discharged/);
      const dischargedAt = await dischargedAtOn(doctor, chart);

      // Each entry is on the chart timed before the discharge, or was refused and is not there.
      await nurse.goto(ward);
      await pageShown(nurse);
      // One list with the ward round notes since hospital feedback round 1 (1.4): its nursing entries.
      const noteRow = panel(nurse, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="nursing"]').filter({ hasText: noteText });
      if (charted.flash === "Nursing note added to the chart.") {
        await expect(noteRow).toHaveCount(1);
        expect(await instant(noteRow.locator("time")), `iteration ${i}: the accepted note is timed before the discharge`).toBeLessThanOrEqual(
          dischargedAt
        );
      } else {
        expect(charted.flash, seen(charted)).toBe(closed);
        expect(charted.to).toBe(ward);
        await expect(noteRow).toHaveCount(0);
      }
      const readingRow = panel(nurse, "Vitals Chart").getByRole("row").filter({ hasText: bp });
      if (reading.flash === "Vitals added to the chart.") {
        await expect(readingRow).toHaveCount(1);
        expect(await instant(readingRow.locator("time")), `iteration ${i}: the accepted reading is timed before the discharge`).toBeLessThanOrEqual(
          dischargedAt
        );
      } else {
        expect(reading.flash, seen(reading)).toBe(closed);
        expect(reading.to).toBe(ward);
        await expect(readingRow).toHaveCount(0);
      }
      record(
        `ward entries ${offset} ms after the discharge: note ${charted.flash === closed ? "refused" : "recorded before it"}; ` +
          `vitals ${reading.flash === closed ? "refused" : "recorded before it"}`
      );

      if (i === OFFSETS.length - 1) {
        // A ward chart drawn before the discharge, sent after it: refused, nothing written.
        const late = `Late entry ${tag}`;
        expect((await post(nurse, ward, addNote, { admissionId, shift: SHIFTS[0], note: late })).flash).toBe(closed);
        expect((await post(nurse, ward, addVitals, { admissionId, bp: "118/76", pulse: "70", temp: "", spo2: "99", weight: "" })).flash).toBe(
          closed
        );
        await nurse.goto(ward);
        await pageShown(nurse);
        await expect(panel(nurse, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="nursing"]').filter({ hasText: late })).toHaveCount(0);
        await expect(panel(nurse, "Vitals Chart").getByRole("row").filter({ hasText: "118/76" })).toHaveCount(0);
      }
      await turnRound(desk, bedId);
    }
  } finally {
    await closeAll([doctor, nurse, desk]);
  }
});

/* ── 3 · Moving a reservation is all or nothing (GAP-142) ────────────────── */

test("GAP-142: a reservation moved to a bed taken a moment earlier is refused and the original reservation stays", async ({
  page,
  browser,
}) => {
  const nurse = await session(browser, "nurse");
  const desk = await session(browser, "front_desk");
  const doctor = await session(browser, "doctor");
  /** The patients this test admits, discharged again at its end with their beds turned round. */
  const inBeds: { uhid: string; bedId: string }[] = [];
  try {
    const held = await advisedVisit(page);
    await ensureVacantBeds(desk, 4);
    const [bedA] = await vacantBeds(desk);
    const reserve = await actionOf(nurse, "reserveBed", `/beds/${bedA}`, (p) =>
      p.locator("form").filter({ has: p.locator('select[name="encounterId"]') })
    );
    const reserveFor = (bedId: string) =>
      post(nurse, `/beds/${bedId}`, reserve, { bedId, encounterId: held.encounterId, returnTo: `/beds/${bedId}` });
    /** The admission request still holds this bed, as its admit screen says. */
    const holds = async (bedId: string) => {
      const number = await bedNumber(desk, bedId);
      await expect(desk.getByText("Reserved", { exact: true }).first()).toBeVisible();
      await desk.goto(`/admissions/${held.encounterId}/admit`);
      await pageShown(desk);
      await expect(desk.getByText(new RegExp(`^${rx(number)} is reserved for this patient`))).toBeVisible();
    };
    const refusal = /^That bed is no longer vacant\./;

    expect((await reserveFor(bedA)).flash).toBe("Bed reserved for this admission.");
    await holds(bedA);

    // From a stale page: the target was taken by an admission a moment ago.
    let other = await advisedVisit(page);
    const [bedT] = (await vacantBeds(desk)).filter((b) => b !== bedA);
    const admitted = await admit(desk, other.encounterId, bedT);
    expect(admitted.to, seen(admitted)).toBe(`/beds?admitted=${bedT}`);
    inBeds.push({ uhid: other.patient.uhid, bedId: bedT });
    const stale = await reserveFor(bedT);
    expect(stale.flash, seen(stale)).toMatch(refusal);
    await holds(bedA);

    // Racing the admission into the same bed.
    let holding = bedA;
    other = await advisedVisit(page);
    for (const [i, offset] of [0, 80, 160].entries()) {
      await ensureVacantBeds(desk, 2);
      const [target] = (await vacantBeds(desk)).filter((b) => b !== holding);
      const [move, admission] = await Promise.all([
        after(i % 2 ? 0 : offset, () => reserveFor(target)),
        after(i % 2 ? offset : 0, () => admit(desk, other.encounterId, target)),
      ]);
      expect([move.status, admission.status], `iteration ${i}: both answered with a redirect`).toEqual([303, 303]);
      const admittedNow = admission.to === `/beds?admitted=${target}`;
      const movedNow = move.flash === "Bed reserved for this admission.";
      expect([admittedNow, movedNow].filter(Boolean), `iteration ${i}: the bed went to one of them (${seen(move)} | ${seen(admission)})`).toHaveLength(1);
      record(`move ${i}: ${admittedNow ? "the admission took the bed; the move was refused" : "the move took the bed; the admission was refused"}`);
      if (admittedNow) {
        inBeds.push({ uhid: other.patient.uhid, bedId: target });
        expect(move.flash).toMatch(refusal);
        await holds(holding);
        other = await advisedVisit(page);
      } else {
        expect(admission.to).toBe(`/admissions/${other.encounterId}/admit?bed=taken`);
        holding = target;
        await holds(target);
      }
    }

    // The ward as it was found: the reservation released, and each patient
    // admitted here discharged with their bed turned round.
    await desk.goto(`/beds/${holding}`);
    await pageShown(desk);
    await desk.getByRole("button", { name: "Release Reservation" }).click();
    await expect(desk.getByText("Reservation released. The bed is vacant.")).toBeVisible();
    for (const stay of inBeds) {
      const admissionId = await admissionOf(nurse, stay.uhid);
      const chart = `/doctor/inpatients/${admissionId}`;
      const discharge = await actionOf(doctor, "dischargePatient", chart, (p) =>
        p.locator("form").filter({ has: p.locator('select[name="dischargeType"]') })
      );
      const done = await post(doctor, chart, discharge, dischargeForm(admissionId, `(after GAP-142 ${RUN})`));
      expect(done.flash, seen(done)).toMatch(/^Patient discharged/);
      await turnRound(desk, stay.bedId);
    }
  } finally {
    await closeAll([nurse, desk, doctor]);
  }
});

/* ── 4 · One username, two administrators (NEW-006) ──────────────────────── */

test("NEW-006: the same new login created by two administrators at once: one saved, the other told the username is taken", async ({
  browser,
}) => {
  const first = await session(browser, "admin");
  const second = await session(browser, "admin");
  try {
    const save = await actionOf(first, "saveUser", "/masters/users", (p) =>
      p.locator("form").filter({ has: p.getByRole("button", { name: "Add User" }) })
    );
    for (const i of [0, 1, 2]) {
      const username = `race.${RUN}.${i}`;
      // Created disabled, as the other login specs leave theirs: no extra
      // one-click profile ever appears for the specs that pick one by role.
      const form = {
        name: `Selvi Murugan ${RUN.slice(-4)}${i}`,
        role: "nurse",
        username,
        password: freshPassword("Ward"),
        active: "disabled",
        consultantId: "",
      };
      const [r1, r2] = await Promise.all([post(first, "/masters/users", save, form), post(second, "/masters/users", save, form)]);
      expect([r1.status, r2.status], `iteration ${i}: both answered with a redirect, never an error page (${seen(r1)} | ${seen(r2)})`).toEqual([
        303, 303,
      ]);
      expect(
        [r1.flash, r2.flash].filter((f) => f.startsWith("User saved.")),
        `iteration ${i}: one saved (${seen(r1)} | ${seen(r2)})`
      ).toHaveLength(1);
      expect(
        [r1.flash, r2.flash].filter((f) => f === `The username "${username}" is already taken.`),
        `iteration ${i}: the other told the username is taken`
      ).toHaveLength(1);
      await first.goto("/masters/users");
      await pageShown(first);
      await expect(first.locator(`tr[data-username="${username}"]`), "one login").toHaveCount(1);
    }
  } finally {
    await closeAll([first, second]);
  }
});

/* ── 5 · The same reschedule twice at once (NEW-009) ─────────────────────── */

test("NEW-009: the same appointment reschedule from two desks at once moves it once; the other desk is told it is already there", async ({
  page,
  browser,
}) => {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, person());
  const day = isoDay(daysFromNow(20 + Math.floor(Math.random() * 40)));
  await page.goto(`/appointments/new?date=${day}&patientId=${patient.id}`);
  await pageShown(page);
  const href = (await page.locator('a[href*="consultantId="]').first().getAttribute("href")) ?? "";
  const consultantId = new URL(href, "http://localhost").searchParams.get("consultantId") ?? "";
  expect(consultantId, "a consultant to book with").not.toBe("");
  const appointmentId = await bookLatestFreeSlot(page, day, consultantId, patient.id, "Review of the blood sugar log");
  expect(appointmentId, "a free slot that day").not.toBe("");

  const desks = [await session(browser, "front_desk"), await session(browser, "front_desk")];
  try {
    const move = await actionOf(desks[0], "rescheduleAppointment", `/appointments/${appointmentId}`, (p) =>
      p.locator("form").filter({ has: p.getByRole("button", { name: "Move Appointment" }) })
    );
    const rescheduled = async () => {
      await page.goto(`/appointments/${appointmentId}`);
      await pageShown(page);
      return panel(page, "History").getByText("Rescheduled", { exact: true }).count();
    };
    for (const i of [0, 1, 2]) {
      await page.goto(`/appointments/new?date=${day}&consultantId=${consultantId}&patientId=${patient.id}`);
      const free = await page
        .locator('input[name="slot"]:not([disabled])')
        .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
      expect(free.length, "a free slot to move to").toBeGreaterThan(0);
      const before = await rescheduled();
      const fields = { appointmentId, date: day, consultantId, slot: free[0], reason: "Patient requested another time" };
      const [r1, r2] = await Promise.all(desks.map((d) => post(d, `/appointments/${appointmentId}`, move, fields)));
      expect([r1.status, r2.status]).toEqual([303, 303]);
      const moved = [r1, r2].filter((r) => r.flash.startsWith("Appointment moved to"));
      expect(moved, `iteration ${i}: moved once (${seen(r1)} | ${seen(r2)})`).toHaveLength(1);
      const other = moved[0] === r1 ? r2 : r1;
      expect(other.flash, "no clash with itself").not.toContain("already has an appointment");
      expect(other.flash).toMatch(/^(Already rescheduled to that slot|That is the slot it is already booked in)/);
      expect(other.tone).toBe("info");
      expect(await rescheduled(), `iteration ${i}: one move on the history`).toBe(before + 1);
    }
  } finally {
    await closeAll(desks);
  }
});
