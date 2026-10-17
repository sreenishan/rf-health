import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { fillRemainingRequired, pageShown, panel, rx } from "./support/ui";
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
import { SHIFTS } from "../src/lib/constants";
import type { Role } from "../src/lib/access";

/**
 * Races and stale forms (verification of 16 Oct, packages contention and
 * duplicate-submit). Each check sends the same server action from two signed-in
 * sessions at the same moment, a few times over with the start of one side held
 * back by a few milliseconds, and asserts exactly one success, a clean refusal
 * (a redirect with its message, never an error page) and a consistent record:
 *
 *  1. GAP-033 / C-OT-3: one patient's two fit cases, with two surgeons, are
 *     scheduled into OT 1 (09:00, 120 min) and OT 2 (09:30, 60 min) at once:
 *     one is scheduled, the other refused naming it; a reschedule into an
 *     overlap with the patient's other case is refused the same way; the same
 *     reschedule sent twice at once moves the case once (NEW-009).
 *  2. GAP-126 / C-DIS-1 and GAP-125 / C-NUR-1: two doctors discharge one stay
 *     with different summaries while a nurse charts a note and vitals: one
 *     discharge and its summary; the other doctor is told who discharged it and
 *     when, and nothing of theirs is written; a note or reading is either
 *     recorded before the discharge or refused, never after it.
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
 * WRITES DATA (about a dozen patients with OPD visits, admissions, discharges,
 * reservations and admitted patients left in their beds; surgery cases on days
 * months ahead with nothing else booked, cancelled at the end; one appointment;
 * three logins): run it against a disposable server.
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
    await page.goto((await cleaning.getAttribute("href"))!);
    await pageShown(page);
    await page.getByRole("button", { name: /Mark Clean/ }).click();
    await expect(page.getByText("Bed cleaned and ready for the next admission.")).toBeVisible();
  }
  expect((await vacantBeds(page)).length, `${want} vacant beds on the board`).toBeGreaterThanOrEqual(want);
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
  const admin = await session(browser, "admin");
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
          post(admin, `/surgeries/${b}`, schedule, { surgeryId: b, scheduledAt: `${day}T09:30`, theatre: "OT 2", durationMinutes: 60 })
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
      record(`schedule ${i}: the ${winner === a ? "OT 1 case (doctor)" : "OT 2 case (administrator)"} was scheduled, the other refused`);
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
        post(admin, `/surgeries/${last.loser}`, reschedule, fields),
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
    await closeAll([doctor, admin]);
  }
});

/* ── 2 · Two discharges and a nurse charting (GAP-126, GAP-125) ──────────── */

test("GAP-126 and GAP-125: two doctors discharge one stay while a nurse charts: one discharge, the other told who and when; nothing lands after it", async ({
  page,
  browser,
}) => {
  const names: Record<"doctor" | "admin", string> = {
    doctor: await loginName(page, "doctor"),
    admin: await loginName(page, "admin"),
  };
  const doctor = await session(browser, "doctor");
  const admin = await session(browser, "admin");
  const nurse = await session(browser, "nurse");
  const desk = await session(browser, "front_desk");
  try {
    // The nurse's note and vitals go out this long after the two discharges, so
    // over the iterations they land before, during and after them.
    const OFFSETS = [0, 150, 300, 450];
    for (const [i, offset] of OFFSETS.entries()) {
      const { patient, encounterId } = await advisedVisit(page);
      await ensureVacantBeds(desk, 1);
      const [bedId] = await vacantBeds(desk);
      const admitted = await admit(desk, encounterId, bedId);
      expect(admitted.to, seen(admitted)).toBe(`/beds?admitted=${bedId}`);
      const admissionId = await admissionOf(nurse, patient.uhid);
      const chart = `/doctor/inpatients/${admissionId}`;
      const ward = `/nurse/inpatients/${admissionId}`;
      const discharge = await actionOf(doctor, "dischargePatient", chart, (p) =>
        p.locator("form").filter({ has: p.locator('select[name="dischargeType"]') })
      );
      const addNote = await actionOf(nurse, "addNursingNote", ward, (p) =>
        p.locator("form").filter({ has: p.locator('[name="note"]') })
      );
      const addVitals = await actionOf(nurse, "addWardVitals", ward, (p) =>
        p.locator("form").filter({ has: p.locator('input[name="bp"]') })
      );

      const tag = (who: string) => `(${who} ${RUN}-${i})`;
      const summary = (who: string) => ({
        admissionId,
        dischargeType: "Routine Discharge",
        f_diagnosis: `Community-acquired pneumonia, resolved ${tag(who)}`,
        f_course_in_hospital: "Treated with intravenous antibiotics; afebrile for 48 hours before discharge.",
      });
      const noteText = `Comfortable on room air, walking to the washroom with help ${tag("ward")}`;
      const bp = `${120 + i}/${80 + i}`;
      const [byDoctor, byAdmin, charted, reading] = await Promise.all([
        post(doctor, chart, discharge, summary("first")),
        post(admin, chart, discharge, summary("second")),
        after(offset, () => post(nurse, ward, addNote, { admissionId, shift: SHIFTS[0], note: noteText })),
        after(offset + 40, () => post(nurse, ward, addVitals, { admissionId, bp, pulse: String(72 + i), temp: "", spo2: "98", weight: "" })),
      ]);
      for (const r of [byDoctor, byAdmin, charted, reading]) {
        expect(r.status, `iteration ${i}: every request answered with a redirect (${seen(r)})`).toBe(303);
      }

      // GAP-126: one discharge; the other doctor is told who discharged and when, and nothing of theirs is kept.
      const discharged = [byDoctor, byAdmin].filter((r) => r.flash.startsWith("Patient discharged"));
      expect(discharged, `iteration ${i}: exactly one discharge (${seen(byDoctor)} | ${seen(byAdmin)})`).toHaveLength(1);
      const doctorWon = discharged[0] === byDoctor;
      const lost = doctorWon ? byAdmin : byDoctor;
      expect(lost.flash, "the second doctor is told who discharged the patient").toMatch(/^Not discharged\./);
      expect(lost.flash).toContain(doctorWon ? names.doctor : names.admin);
      expect(lost.tone).toBe("error");
      expect(lost.to).toBe(chart);

      await doctor.goto(chart);
      await pageShown(doctor);
      await expect(doctor.getByRole("heading", { name: "Discharge Summary", exact: true }), "one discharge summary").toHaveCount(1);
      await expect(doctor.getByText(tag(doctorWon ? "first" : "second"))).toHaveCount(1);
      await expect(doctor.getByText(tag(doctorWon ? "second" : "first")), "the second summary is not kept").toHaveCount(0);
      const dischargedAt = await instant(doctor.locator('xpath=//div[div[normalize-space(.)="Discharged"]]//time'));

      // GAP-125: the note and the reading are recorded before the discharge, or refused.
      await nurse.goto(ward);
      await pageShown(nurse);
      const closed = "This patient has been discharged. The ward chart is closed to new entries.";
      const noteRow = panel(nurse, "Nursing Notes").getByRole("row").filter({ hasText: noteText });
      if (charted.flash === "Nursing note added to the chart.") {
        await expect(noteRow).toHaveCount(1);
        expect(await instant(noteRow.locator("time")), `iteration ${i}: the accepted note is timed before the discharge`).toBeLessThanOrEqual(
          dischargedAt
        );
      } else {
        expect(charted.flash, seen(charted)).toBe(closed);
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
        await expect(readingRow).toHaveCount(0);
      }
      record(
        `discharge ${i} (ward entries ${offset} ms later): discharged by the ${doctorWon ? "doctor" : "administrator"}; ` +
          `note ${charted.flash === closed ? "refused" : "recorded before it"}; vitals ${reading.flash === closed ? "refused" : "recorded before it"}`
      );

      if (i === OFFSETS.length - 1) {
        // A stale discharge form, sent after the stay was discharged: refused, nothing written.
        const stale = await post(doctor, chart, discharge, summary("stale"));
        expect(stale.flash, seen(stale)).toMatch(/^Not discharged/);
        expect(stale.flash).toContain(doctorWon ? "You already discharged" : names.admin);
        await doctor.goto(chart);
        await pageShown(doctor);
        await expect(doctor.getByRole("heading", { name: "Discharge Summary", exact: true })).toHaveCount(1);
        await expect(doctor.getByText(tag("stale"))).toHaveCount(0);
        // A stale ward chart: refused too.
        const late = await post(nurse, ward, addNote, { admissionId, shift: SHIFTS[0], note: `Late entry ${tag("ward")}` });
        expect(late.flash).toBe(closed);
      }
    }
  } finally {
    await closeAll([doctor, admin, nurse, desk]);
  }
});

/* ── 3 · Moving a reservation is all or nothing (GAP-142) ────────────────── */

test("GAP-142: a reservation moved to a bed taken a moment earlier is refused and the original reservation stays", async ({
  page,
  browser,
}) => {
  const nurse = await session(browser, "nurse");
  const desk = await session(browser, "front_desk");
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
        expect(move.flash).toMatch(refusal);
        await holds(holding);
        other = await advisedVisit(page);
      } else {
        expect(admission.to).toBe(`/admissions/${other.encounterId}/admit?bed=taken`);
        holding = target;
        await holds(target);
      }
    }
  } finally {
    await closeAll([nurse, desk]);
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
      const form = {
        name: `Selvi Murugan ${RUN.slice(-4)}${i}`,
        role: "nurse",
        username,
        password: freshPassword("Ward"),
        active: "active",
        consultantId: "",
      };
      const [r1, r2] = await Promise.all([post(first, "/masters/users", save, form), post(second, "/masters/users", save, form)]);
      expect([r1.status, r2.status], `iteration ${i}: both answered with a redirect, never an error page (${seen(r1)} | ${seen(r2)})`).toEqual([
        303, 303,
      ]);
      expect([r1.flash, r2.flash].filter((f) => f === "User saved."), `iteration ${i}: one saved`).toHaveLength(1);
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
