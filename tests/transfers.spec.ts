import { expect, test, type Locator, type Page } from "@playwright/test";
import { fillRemainingRequired, pageShown, panel, rx } from "./support/ui";
import {
  RUN,
  bookWalkIn,
  isoDay,
  loginName,
  noteForm,
  openConsultation,
  orderInvestigation,
  prescribe,
  registerPatient,
  signInAs,
  type NewPatient,
  type Registered,
} from "./support/journey";
import { releaseReport } from "./support/lab-release";

/**
 * GAP-005, owner decision: transfers during an inpatient stay, in the browser.
 *
 *  1. A nurse moves an admitted patient to a vacant bed in another ward, from
 *     the ward chart: the old bed goes to Cleaning, the new one is Occupied,
 *     the chart, the bed board and the patient record show the move, and it
 *     is audited.
 *  2. The server refuses a move by another role, with a reason off the list,
 *     no bed, the same bed, a long note, into a bed that is not free or does
 *     not exist, or from a bed the patient has already left; three identical
 *     moves sent at the same moment move the patient once.
 *  3. The front desk moves a patient from the bed board; two patients sent to
 *     one vacant bed at the same moment: one lands, the other stays put.
 *  4. A doctor hands the stay to another consultant (chart, bed board, record,
 *     audit; the OPD activity report keeps the visit with the consultant who
 *     saw it; the OPD prescription keeps its consultant and signature); other
 *     roles, a change to the same consultant or to one not on the list, a
 *     repeated change and a reason off the list are refused, and two changes
 *     sent at once make one (back to the first consultant).
 *  5. Through those two changes, each issued document names the consultant of
 *     its own time: the prescription the consultant who saw the visit, and a
 *     medicine prescribed on the ward between the changes the second; the
 *     released report of a lab test and the signed report of an imaging study
 *     ordered between the changes the second, as do their rows on the
 *     patient record.
 *  6. While the stay is open its day is still running: on the running bill but
 *     not posted (Post All leaves it, a crafted post is refused). After
 *     same-day moves and the discharge the final bill charges the stay's days
 *     exactly as without them (one 24-hour block), at the ward the patient
 *     spent most of it in; a discharged stay refuses both a move and a
 *     consultant change.
 *
 * Refusals are sent the way a form posted without JavaScript would be (the
 * `$ACTION_ID_<id>` field read off the form on a freshly loaded page), from the
 * signed-in page with its cookies, so the server, not the screen, refuses. The
 * pure rules are in transfer-rules.spec.ts.
 *
 * WRITES DATA (two patients, each with an OPD visit advised admission and
 * admitted; several bed moves, two consultant changes, one medicine
 * prescribed on the ward, one lab test ordered, collected and released, one
 * imaging study ordered, performed and reported, one discharge and one final
 * bill; beds left in
 * Cleaning, and beds in Cleaning marked clean when the board has too few
 * vacant ones): run it against a disposable server, or reset the demo
 * afterwards.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
/** The first patient's admission is back-dated this far, so the moves made in this run are a small part of the day. */
const HOURS_AGO = 3;

const PEOPLE: Record<"ward" | "desk", NewPatient> = {
  ward: {
    name: "Lakshmi Narayanan",
    age: "63",
    sex: "Female",
    phone: `81${RUN}`,
    address: "No. 9, Bharathi Street, West Mambalam, Chennai 600033",
  },
  desk: {
    name: "Karthikeyan Subramaniam",
    age: "55",
    sex: "Male",
    phone: `82${RUN}`,
    address: "No. 41, Kamaraj Nagar, Adyar, Chennai 600020",
  },
};

type Stay = Registered & {
  encounterId: string;
  admissionId: string;
  /** The bed admitted into, and its ward and rate. */
  bedId: string;
  place: string;
  rate: number;
  /** The admission time typed on the form. */
  admittedAt: Date;
};

const stays: Partial<Record<"ward" | "desk", Stay>> = {};

/* ── Screen pieces ───────────────────────────────────────────────────────── */

const pad = (n: number) => String(n).padStart(2, "0");
const localInput = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function rupees(text: string): number {
  const m = text.match(/₹\s*([\d,]+)/);
  if (!m) throw new Error(`No rupee figure in ${JSON.stringify(text)}`);
  return Number(m[1].replace(/,/g, ""));
}

const movesPanel = (page: Page) => panel(page, "Bed Moves and Consultant Changes");

/** The patient record has no page title (its banner names the patient): wait for the banner. */
async function recordShown(page: Page): Promise<void> {
  await expect(page.locator("[data-patient-banner]").first()).toBeVisible();
}
const bedTile = (page: Page, bedId: string) => page.locator(`a[href="/beds/${bedId}"]`).first();

/** A bed's place ("General Ward · G-03") and daily rate, off its own page. */
async function bedFacts(page: Page, bedId: string): Promise<{ place: string; rate: number }> {
  await page.goto(`/beds/${bedId}`);
  await pageShown(page);
  const place = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
  const subtitle = await page.getByRole("heading", { level: 1 }).locator("xpath=following-sibling::*[1]").innerText();
  return { place, rate: rupees(subtitle) };
}

/** The beds offered on a Move to Another Bed form: value, label, and the ward's rate. */
async function offeredBeds(form: Locator): Promise<{ value: string; text: string; rate: number; ward: string }[]> {
  return form.locator('select[name="toBedId"] optgroup').evaluateAll((groups) =>
    groups.flatMap((g) => {
      const label = (g as HTMLOptGroupElement).label;
      const rate = Number((label.match(/₹\s*([\d,]+)/)?.[1] ?? "0").replace(/,/g, ""));
      const ward = label.split(" · ")[0];
      return [...g.querySelectorAll("option")].map((o) => ({ value: o.value, text: (o.textContent ?? "").trim(), rate, ward }));
    })
  );
}

/** The patient's current bed id, as the ward chart's move form carries it. */
async function currentBedOnChart(page: Page, admissionId: string): Promise<string> {
  await page.goto(`/nurse/inpatients/${admissionId}`);
  await pageShown(page);
  return (await page.locator('form[data-transfer-form] input[name="fromBedId"]').inputValue()).trim();
}

/** Reports & MIS, OPD Activity for today: visits per consultant, by name. */
async function opdByConsultant(page: Page): Promise<Map<string, number>> {
  const day = isoDay(new Date());
  await page.goto(`/reports?from=${day}&to=${day}`);
  await pageShown(page);
  const table = page.locator("table").filter({ has: page.locator("caption", { hasText: "Out-patient visits by consultant" }) });
  await expect(table).toHaveCount(1);
  const rows = await table.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => {
      const cells = tr.querySelectorAll("td");
      return [(cells[0]?.childNodes[0]?.textContent ?? "").trim(), Number((cells[1]?.textContent ?? "0").trim())] as const;
    })
  );
  return new Map(rows);
}

/** A field of a printed document's identity strip, by its label ("Consultant", "Referring Consultant"). */
async function docField(page: Page, label: string): Promise<string> {
  const value = page.locator(`xpath=//div[div[1][normalize-space(.)="${label}"]]/div[2]`).first();
  await expect(value, `${label} on the document`).toBeVisible();
  return (await value.innerText()).trim();
}

/** The printed prescription of a visit: the consultant it names, and its signature block (name, Reg. No.). */
async function prescriptionConsultant(page: Page, encounterId: string): Promise<{ field: string; signature: string }> {
  await page.goto(`/print/prescription/${encounterId}`);
  const signature = page.locator('[data-signature="consultant"]');
  await expect(signature).toBeVisible();
  return { field: await docField(page, "Consultant"), signature: (await signature.innerText()).trim() };
}

/** A form's `$ACTION_ID_<id>` field on the page as served. */
async function actionFieldOf(form: Locator, what: string): Promise<string> {
  const name = await form.locator('input[type="hidden"][name^="$ACTION_ID_"]').first().getAttribute("name");
  expect(name, what).toBeTruthy();
  return name!;
}

/** The flash message the last action left for the next page, or null. */
async function flashLeft(page: Page): Promise<string | null> {
  const cookie = (await page.context().cookies()).find((c) => c.name === "rf_flash");
  if (!cookie) return null;
  let value = cookie.value;
  while (value.startsWith("%")) value = decodeURIComponent(value);
  return (JSON.parse(value) as { message: string }).message;
}

/** Post a server action as forms without JavaScript would, to `path`, all bodies at the same moment. */
async function crafted(page: Page, path: string, actionField: string, ...bodies: Record<string, string>[]): Promise<string | null> {
  await page.context().clearCookies({ name: "rf_flash" });
  await page.evaluate(
    async ({ path, actionField, bodies }) => {
      await Promise.all(
        bodies.map((fields) => {
          const body = new FormData();
          body.append(actionField, "");
          for (const [k, v] of Object.entries(fields)) body.append(k, v);
          return fetch(path, { method: "POST", body, cache: "no-store" });
        })
      );
    },
    { path, actionField, bodies }
  );
  return flashLeft(page);
}

/* ── Setup ───────────────────────────────────────────────────────────────── */

/**
 * At least `want` vacant beds on the board: beds left in Cleaning (by earlier
 * moves and discharges) are turned round the way housekeeping does, through
 * Mark Clean & Ready. Run as a nurse or the front desk.
 */
async function ensureVacantBeds(page: Page, want: number): Promise<void> {
  const vacant = () => page.locator('a[href^="/beds/"][title$=" · Vacant"]').count();
  for (let i = 0; i < 30; i++) {
    await page.goto("/beds");
    await pageShown(page);
    if ((await vacant()) >= want) return;
    const cleaning = page.locator('a[href^="/beds/"][title*=" · Cleaning"]').first();
    if ((await cleaning.count()) === 0) break;
    await page.goto((await cleaning.getAttribute("href"))!);
    await pageShown(page);
    await page.getByRole("button", { name: /Mark Clean/ }).click();
    await expect(page.getByText("Bed cleaned and ready for the next admission.")).toBeVisible();
  }
  expect(await vacant(), `${want} vacant beds on the board`).toBeGreaterThanOrEqual(want);
}

/**
 * A new patient's General Medicine visit, advised admission by the doctor and
 * admitted by the front desk into the first vacant bed that takes the
 * admission time (`admittedAt`, back-dated when asked).
 */
async function admittedPatient(page: Page, p: NewPatient, admittedAt: Date): Promise<Stay> {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, p);
  await bookWalkIn(page, patient.id, DEPARTMENT);

  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  await fillRemainingRequired(noteForm(page), "Admit for observation and intravenous antibiotics.");
  await page.getByRole("button", { name: "Advise Admission" }).click();
  await page.waitForURL(/\/doctor$/);

  await signInAs(page, "front_desk");
  /** Admit into the n-th vacant bed at `at`: the bed's id, or when the bed was last freed if `at` is before that. */
  const admitInto = async (n: number, at: Date): Promise<{ bedId: string } | { after: number } | null> => {
    await page.goto(`/admissions/${encounterId}/admit`);
    const tile = page.locator('label:has(input[name="bedId"])').nth(n);
    if ((await tile.count()) === 0) return null;
    await tile.click();
    await page.locator('input[name="attendantName"]').fill("Meenakshi Sundaram");
    await page.locator('input[name="attendantPhone"]').fill("9840123456");
    await page.locator('input[name="admittedAt"]').fill(localInput(at));
    await page.getByRole("button", { name: "Confirm Admission" }).click();
    await page.waitForURL(/\/beds\?admitted=\d+|\/admit\?/);
    const bedId = page.url().match(/\/beds\?admitted=(\d+)/)?.[1];
    if (bedId) return { bedId };
    const after = Number(new URL(page.url()).searchParams.get("after"));
    return after > 0 ? { after } : { after: Date.now() };
  };
  // A stay may not begin before the bed's last patient left: the first vacant
  // bed free since `admittedAt`, else the one free the longest, from the next
  // whole minute after it was freed.
  let bedId = "";
  let admittedOn = admittedAt;
  let earliest: { n: number; after: number } | null = null;
  for (let n = 0; !bedId; n++) {
    const r = await admitInto(n, admittedAt);
    if (!r) break;
    if ("bedId" in r) bedId = r.bedId;
    else if (!earliest || r.after < earliest.after) earliest = { n, after: r.after };
  }
  if (!bedId && earliest) {
    const at = new Date(Math.max(admittedAt.getTime(), Math.ceil((earliest.after + 1) / 60_000) * 60_000));
    const r = await admitInto(earliest.n, at);
    if (r && "bedId" in r) {
      bedId = r.bedId;
      admittedOn = at;
    }
  }
  expect(bedId, "admitted into a vacant bed").not.toBe("");
  const facts = await bedFacts(page, bedId);

  await signInAs(page, "nurse");
  await page.goto("/nurse/inpatients");
  const href = await page
    .getByRole("row")
    .filter({ hasText: patient.uhid })
    .locator('a[href^="/nurse/inpatients/"]')
    .first()
    .getAttribute("href");
  const admissionId = href?.match(/\/nurse\/inpatients\/(\d+)$/)?.[1] ?? "";
  expect(admissionId, "the stay on the ward list").not.toBe("");
  return { ...patient, encounterId, admissionId, bedId, place: facts.place, rate: facts.rate, admittedAt: admittedOn };
}

/* ── 1 · A nurse moves the patient ───────────────────────────────────────── */

let nurseName = "";
/** Where the first patient went in test 1. */
let firstMove = { bedId: "", place: "" };

test("a nurse moves an admitted patient to another ward: old bed Cleaning, new Occupied, shown and audited", async ({ page }) => {
  nurseName = await loginName(page, "nurse");
  // Beds for this run: two admissions and five moves.
  await signInAs(page, "nurse");
  await ensureVacantBeds(page, 7);
  const a = await admittedPatient(page, PEOPLE.ward, new Date(Date.now() - HOURS_AGO * 3_600_000));
  stays.ward = a;
  // The moves below take a few minutes; the stay must have begun well before
  // them for the ward of admission to be the day's majority (test 5). A bed
  // freed by an earlier run this same day may hold the admission back.
  expect(Date.now() - a.admittedAt.getTime(), "the stay began at least 15 minutes before the moves").toBeGreaterThan(15 * 60_000);

  await page.goto(`/nurse/inpatients/${a.admissionId}`);
  await pageShown(page);
  const move = panel(page, "Move to Another Bed");
  await expect(move).toContainText(`Now in ${a.place}`);
  const form = move.locator("form[data-transfer-form]");
  // Nothing is chosen in advance.
  await expect(form.locator('select[name="toBedId"]')).toHaveValue("");
  await expect(form.locator('select[name="reason"]')).toHaveValue("");
  await expect(movesPanel(page)).toContainText("No bed moves or consultant changes during this stay.");

  // A vacant bed in another ward, at another rate where the board has one.
  const offered = await offeredBeds(form);
  expect(offered.length, "vacant beds offered").toBeGreaterThan(0);
  const target = offered.find((o) => o.rate !== a.rate) ?? offered.find((o) => !a.place.startsWith(o.ward)) ?? offered[0];
  await form.locator('select[name="toBedId"]').selectOption(target.value);
  await form.locator('select[name="reason"]').selectOption("Step-up of care");
  await form.locator('input[name="note"]').fill("Needs closer monitoring overnight.");
  await form.getByRole("button", { name: "Move Patient" }).click();
  await expect(page.getByText(`${a.name} moved to ${target.text}. ${a.place} is with housekeeping for cleaning.`)).toBeVisible();
  firstMove = { bedId: target.value, place: target.text };

  // The chart: the new bed, and the move with its reason, note, who and when.
  await expect(page).toHaveURL(new RegExp(`/nurse/inpatients/${a.admissionId}$`));
  await expect(panel(page, "Move to Another Bed")).toContainText(`Now in ${target.text}`);
  const moved = movesPanel(page).locator('[data-movement="bed"]');
  await expect(moved).toHaveCount(1);
  await expect(moved).toContainText(`Moved from ${a.place} to ${target.text}`);
  await expect(moved).toContainText("Step-up of care · Needs closer monitoring overnight.");
  await expect(moved).toContainText(`by ${nurseName}`);

  // The bed board: the old bed with housekeeping, the patient in the new bed.
  await page.goto("/beds");
  await pageShown(page);
  await expect(bedTile(page, a.bedId)).toHaveAttribute("title", /· Cleaning/);
  await expect(bedTile(page, a.bedId)).not.toContainText(a.name);
  await expect(bedTile(page, target.value)).toContainText(a.name);
  await expect(bedTile(page, target.value)).toHaveAttribute("data-moved-in", a.place);
  // The legend explains that mark.
  await expect(page.locator('[data-legend="moved-in"]')).toContainText("Moved in from another bed");
  // The new bed's page shows the stay and its move.
  await page.goto(`/beds/${target.value}`);
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(target.text);
  await expect(movesPanel(page)).toContainText(`Moved from ${a.place} to ${target.text}`);

  // The patient record: the move under the stay, and on the record's history.
  await page.goto(`/patients/${a.id}?tab=visits`);
  await recordShown(page);
  await expect(movesPanel(page)).toContainText(`Moved from ${a.place} to ${target.text}`);
  await page.goto(`/patients/${a.id}?tab=history`);
  await recordShown(page);
  const audit = panel(page, "History").locator("li").filter({ hasText: `Moved from ${a.place} to ${target.text}` });
  await expect(audit).toHaveCount(1);
  await expect(audit).toContainText("Bed moved");
  await expect(audit).toContainText("Inpatient stay");
  await expect(audit).toContainText(nurseName);
  await expect(audit).toContainText("Reason: Step-up of care. Needs closer monitoring overnight.");
});

/* ── 2 · Refusals, and a move sent three times ───────────────────────────── */

test("a bed move is refused for other roles, a bad form, a bed not free or already left; sent three times it moves once", async ({ page }) => {
  const a = stays.ward;
  expect(a, "the patient moved by the previous test").toBeTruthy();
  const chart = `/nurse/inpatients/${a!.admissionId}`;

  await signInAs(page, "nurse");
  const cur = await currentBedOnChart(page, a!.admissionId);
  expect(cur).toBe(firstMove.bedId);
  const form = panel(page, "Move to Another Bed").locator("form[data-transfer-form]");
  const field = await actionFieldOf(form, "the move form's action field");
  const vacant = (await offeredBeds(form))[0];
  expect(vacant, "a vacant bed").toBeTruthy();
  const body = { admissionId: a!.admissionId, fromBedId: cur, toBedId: vacant.value, reason: "Clinical need", returnTo: chart };

  // Other roles: refused by the server, nothing moved.
  for (const role of ["doctor", "billing"] as const) {
    await signInAs(page, role);
    expect(await crafted(page, chart, field, body), role).toBe("Your role does not allow that action.");
  }
  await signInAs(page, "nurse");
  expect(await currentBedOnChart(page, a!.admissionId)).toBe(cur);

  // A bad form: nothing moved.
  expect(await crafted(page, chart, field, { ...body, reason: "Patient wanted a window" })).toBe(
    "Not moved. Choose why the patient is being moved."
  );
  expect(await crafted(page, chart, field, { ...body, toBedId: "" })).toBe("Not moved. Choose the bed to move the patient to.");
  expect(await crafted(page, chart, field, { ...body, toBedId: cur })).toBe(
    "Not moved. Choose a bed other than the one the patient is in."
  );
  expect(await crafted(page, chart, field, { ...body, note: "Monitoring needed. ".repeat(16).slice(0, 301) })).toBe(
    "Not moved. Keep the note to 300 characters."
  );

  // Not free: the bed just left is being cleaned.
  expect(await crafted(page, chart, field, { ...body, toBedId: a!.bedId })).toBe(
    `Not moved. ${a!.place} is no longer free (being cleaned). Choose another bed.`
  );
  // A form opened on the bed the patient has since left.
  expect(await crafted(page, chart, field, { ...body, fromBedId: a!.bedId })).toBe(
    `Not moved. The patient is no longer in that bed: they are now in ${firstMove.place}. Nothing was changed.`
  );
  // A bed that does not exist.
  expect(await crafted(page, chart, field, { ...body, toBedId: "999999" })).toBe(
    "Not moved. That bed was not found. Choose another."
  );
  expect(await currentBedOnChart(page, a!.admissionId)).toBe(cur);
  await expect(movesPanel(page).locator('[data-movement="bed"]')).toHaveCount(1);

  // The same move sent three times at once (a double click, another tab): it moves once.
  await crafted(page, chart, field, body, body, body);
  expect(await currentBedOnChart(page, a!.admissionId)).toBe(vacant.value);
  const moves = movesPanel(page).locator('[data-movement="bed"]');
  await expect(moves).toHaveCount(2);
  await expect(moves.first()).toContainText(`Moved from ${firstMove.place} to ${vacant.text}`);
  await page.goto("/beds");
  await pageShown(page);
  await expect(bedTile(page, vacant.value)).toContainText(a!.name);
  await expect(bedTile(page, cur)).toHaveAttribute("title", /· Cleaning/);
  firstMove = { bedId: vacant.value, place: vacant.text };
});

/* ── 3 · The front desk, from the bed board ──────────────────────────────── */

test("the front desk moves a patient from the bed board; two patients sent to one bed at once: one lands", async ({ page }) => {
  const a = stays.ward;
  expect(a, "the first patient").toBeTruthy();
  // An admission, a move, and a bed both patients are sent to.
  await signInAs(page, "front_desk");
  await ensureVacantBeds(page, 4);
  // A few minutes back, so the time typed is never after the form's own "now" (its max).
  const b = await admittedPatient(page, PEOPLE.desk, new Date(Date.now() - 5 * 60_000));
  stays.desk = b;

  await signInAs(page, "front_desk");
  await page.goto("/beds");
  await pageShown(page);
  await bedTile(page, b.bedId).click();
  await page.waitForURL(new RegExp(`/beds/${b.bedId}$`));
  // Loaded afresh: after a client-side navigation React renders forms without their action field.
  await page.reload();
  await pageShown(page);
  const form = panel(page, "Move to Another Bed").locator("form[data-transfer-form]");
  const field = await actionFieldOf(form, "the move form's action field");
  const offered = await offeredBeds(form);
  expect(offered.length, "vacant beds offered").toBeGreaterThan(1);
  const target = offered[0];
  await form.locator('select[name="toBedId"]').selectOption(target.value);
  await form.locator('select[name="reason"]').selectOption("Patient or family request");
  await form.getByRole("button", { name: "Move Patient" }).click();

  // On to the patient's new bed, which shows them and the move.
  await page.waitForURL(new RegExp(`/beds/${target.value}$`));
  await expect(page.getByText(`${b.name} moved to ${target.text}. ${b.place} is with housekeeping for cleaning.`)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(target.text);
  await expect(page.locator("[data-patient-banner]").first()).toContainText(b.name);
  await expect(movesPanel(page)).toContainText(`Moved from ${b.place} to ${target.text}`);
  await expect(movesPanel(page)).toContainText("Patient or family request");
  await page.goto("/beds");
  await pageShown(page);
  await expect(bedTile(page, b.bedId)).toHaveAttribute("title", /· Cleaning/);
  await expect(bedTile(page, target.value)).toContainText(b.name);

  // Into a bed another patient is in: refused.
  const path = `/beds/${target.value}`;
  const bBody = { admissionId: b.admissionId, fromBedId: target.value, reason: "Clinical need", returnTo: path };
  expect(await crafted(page, path, field, { ...bBody, toBedId: firstMove.bedId })).toBe(
    `Not moved. ${firstMove.place} is no longer free (occupied). Choose another bed.`
  );

  // Both patients sent to the same vacant bed at the same moment: one lands there, the other stays put.
  await page.goto(path);
  await pageShown(page);
  const contested = (await offeredBeds(panel(page, "Move to Another Bed").locator("form[data-transfer-form]")))[0];
  await crafted(
    page,
    path,
    field,
    { ...bBody, toBedId: contested.value },
    { admissionId: a!.admissionId, fromBedId: firstMove.bedId, toBedId: contested.value, reason: "Clinical need", returnTo: path }
  );
  await page.goto("/beds");
  await pageShown(page);
  const inContested = await bedTile(page, contested.value).innerText();
  const landed = [a!.name, b.name].filter((n) => inContested.includes(n));
  expect(landed, "exactly one patient in the contested bed").toHaveLength(1);
  // The other is still where they were.
  if (landed[0] === a!.name) {
    await expect(bedTile(page, target.value)).toContainText(b.name);
    firstMove = { bedId: contested.value, place: contested.text };
  } else {
    await expect(bedTile(page, firstMove.bedId)).toContainText(a!.name);
  }
});

/* ── 4 · A doctor changes the treating consultant ────────────────────────── */

/** The consultant who saw the visit and the one it was handed to (test 4). */
const treating = { first: "", second: "" };
/** The visit's printed prescription as issued, before any change (test 4). */
let rxIssued: { field: string; signature: string } | null = null;
/** The lab test ordered while the second consultant was treating (test 4). */
let labBetween = "";
/** The imaging study ordered while the second consultant was treating (test 4), found on the worklist by its history. */
let imagingBetween = "";
const IMAGING_HISTORY = `Fever with productive cough on the ward, rule out consolidation (${RUN})`;
/** A medicine prescribed on the ward while the second consultant was treating (test 4). */
const WARD_DRUG = { name: "Tab. Paracetamol 650mg", dose: "1 tab", frequency: "1-0-1", duration: "5 days", quantity: "10" };
/** Prescribed on the ward before the first change, and after the change back: both under the first consultant. */
const WARD_DRUG_BEFORE = { name: "Tab. Pantoprazole 40mg", dose: "1 tab", frequency: "1-0-0", duration: "5 days", quantity: "5" };
const WARD_DRUG_AFTER = { name: "Tab. Cetirizine 10mg", dose: "1 tab", frequency: "0-0-1", duration: "5 days", quantity: "5" };

test("a doctor hands the stay to another consultant; other roles, no change and a repeated change are refused", async ({ page }) => {
  const a = stays.ward;
  expect(a, "the first patient").toBeTruthy();
  const doctor = await loginName(page, "doctor");
  // Today's OPD visits by consultant, before the change.
  await signInAs(page, "admin");
  const opdBefore = await opdByConsultant(page);
  await signInAs(page, "doctor");
  // The OPD prescription as issued, before any change.
  rxIssued = await prescriptionConsultant(page, a!.encounterId);
  const chart = `/doctor/inpatients/${a!.admissionId}`;
  await page.goto(chart);
  await pageShown(page);
  // A medicine prescribed on the ward before any change: under the first consultant (test 5).
  await prescribe(page, WARD_DRUG_BEFORE, /^Prescriptions$/);
  await page.goto(chart);
  await pageShown(page);
  const panelOf = panel(page, "Treating Consultant");
  const form = panelOf.locator("form[data-consultant-form]");
  const field = await actionFieldOf(form, "the change form's action field");
  const from = await form.locator('input[name="fromConsultantId"]').inputValue();
  const fromName = (await panelOf.locator("header span").first().innerText()).split(" · ")[0].trim();
  await expect(form.locator('select[name="toConsultantId"]')).toHaveValue("");
  await expect(form.locator('select[name="reason"]')).toHaveValue("");
  const options = await form
    .locator('select[name="toConsultantId"] option:not([disabled])')
    .evaluateAll((os) => os.map((o) => ({ value: (o as HTMLOptionElement).value, text: (o.textContent ?? "").trim() })));
  expect(options.length, "consultants to hand over to").toBeGreaterThan(1);
  expect(options.map((o) => o.value)).not.toContain(from);
  const next = options[0];
  const nextName = next.text.split(" · ")[0];
  treating.first = fromName;
  treating.second = nextName;
  // The prescription names the consultant who saw the visit, and is signed by them.
  expect(rxIssued!.field).toBe(fromName);
  expect(rxIssued!.signature).toContain(fromName);
  expect(rxIssued!.signature).toContain("Reg. No.");

  await form.locator('select[name="toConsultantId"]').selectOption(next.value);
  await form.locator('select[name="reason"]').selectOption("Consultant unavailable or on leave");
  await form.locator('input[name="note"]').fill("On leave until Monday.");
  await form.getByRole("button", { name: "Change Consultant" }).click();
  await expect(page.getByText(`${nextName} is now the treating consultant.`)).toBeVisible();

  // The chart, the moves list, the bed board and the patient record.
  // The header names the treating consultant, as does the Treating Consultant panel.
  await expect(page.getByRole("heading", { level: 1 }).locator("xpath=following-sibling::*[1]")).toContainText(nextName);
  await expect(panel(page, "Treating Consultant").locator("header")).toContainText(nextName);
  const change = movesPanel(page).locator('[data-movement="consultant"]');
  await expect(change).toHaveCount(1);
  await expect(change).toContainText(`Consultant changed from ${fromName}`);
  await expect(change).toContainText(`to ${nextName}`);
  await expect(change).toContainText("Consultant unavailable or on leave · On leave until Monday.");
  await expect(change).toContainText(`by ${doctor}`);
  await page.goto("/beds");
  await pageShown(page);
  await expect(bedTile(page, firstMove.bedId)).toContainText(nextName);
  await page.goto(`/patients/${a!.id}?tab=visits`);
  await recordShown(page);
  await expect(panel(page, "All Visits").getByRole("row").filter({ hasText: "IPD" }).first()).toContainText(nextName);
  await expect(movesPanel(page)).toContainText(`Consultant changed from ${fromName}`);
  await page.goto(`/patients/${a!.id}?tab=history`);
  await recordShown(page);
  const audit = panel(page, "History").locator("li").filter({ hasText: `Treating consultant changed from ${fromName} to ${nextName}` });
  await expect(audit).toHaveCount(1);
  await expect(audit).toContainText("Consultant changed");
  await expect(audit).toContainText("Reason: Consultant unavailable or on leave. On leave until Monday.");

  // The prescription issued before the change is not re-attributed: same consultant, signature, Reg. No.
  const rxNow = await prescriptionConsultant(page, a!.encounterId);
  expect(rxNow).toEqual(rxIssued);
  expect(rxNow.signature).not.toContain(nextName);

  // A lab test and an imaging study ordered, and a medicine prescribed, while
  // the new consultant treats the patient (the reports are issued in test 5).
  await page.goto(chart);
  await pageShown(page);
  labBetween = await orderInvestigation(page, "lab", /^Random Blood Sugar/);
  imagingBetween = await orderInvestigation(page, "imaging", /^X-Ray Chest/, IMAGING_HISTORY);
  await prescribe(page, WARD_DRUG, /^Prescriptions$/);

  // Reports: the OPD visit stays with the consultant who saw it; the change moves no count.
  await signInAs(page, "admin");
  const opdAfter = await opdByConsultant(page);
  expect(opdBefore.get(fromName) ?? 0, `${fromName} saw the visit`).toBeGreaterThan(0);
  expect(opdAfter.get(fromName) ?? 0).toBe(opdBefore.get(fromName) ?? 0);
  expect(opdAfter.get(nextName) ?? 0).toBe(opdBefore.get(nextName) ?? 0);

  // Refusals, from the server; nothing changes.
  const body = { admissionId: a!.admissionId, fromConsultantId: next.value, toConsultantId: from, reason: "Patient or family request", returnTo: chart };
  for (const role of ["nurse", "front_desk"] as const) {
    await signInAs(page, role);
    expect(await crafted(page, chart, field, body), role).toBe("Your role does not allow that action.");
  }
  await signInAs(page, "doctor");
  await page.goto(chart);
  await pageShown(page);
  expect(await crafted(page, chart, field, { ...body, toConsultantId: next.value })).toBe(
    "Not changed. That consultant is already treating this patient."
  );
  expect(await crafted(page, chart, field, { ...body, reason: "Clinical need" })).toBe(
    "Not changed. Choose why the consultant is changing."
  );
  // A consultant not on the offered list.
  expect(await crafted(page, chart, field, { ...body, toConsultantId: "999999" })).toBe(
    "Not changed. Choose a consultant from the list."
  );
  // The first change sent again (a second click, a stale tab).
  expect(
    await crafted(page, chart, field, { ...body, fromConsultantId: from, toConsultantId: next.value, reason: "Consultant unavailable or on leave" })
  ).toBe(`Not changed. The treating consultant is now ${nextName}, changed since this chart was opened. Nothing was changed.`);
  await page.goto(chart);
  await pageShown(page);
  await expect(movesPanel(page).locator('[data-movement="consultant"]')).toHaveCount(1);
  await expect(panel(page, "Treating Consultant").locator("header")).toContainText(nextName);

  // Two identical changes sent at once (back to the first consultant): one is made.
  await crafted(page, chart, field, body, body);
  await page.goto(chart);
  await pageShown(page);
  await expect(movesPanel(page).locator('[data-movement="consultant"]')).toHaveCount(2);
  await expect(panel(page, "Treating Consultant").locator("header")).toContainText(fromName);
});

/* ── 5 · Issued documents through two consultant changes ─────────────────── */

test("each issued document names the consultant of its own time, through two consultant changes", async ({ page }) => {
  const a = stays.ward;
  expect(a, "the first patient").toBeTruthy();
  expect(labBetween, "a lab test ordered between the two changes").not.toBe("");
  expect(treating.second, "the consultant handed over to").not.toBe("");

  // Now back with the first consultant, after two changes.
  await signInAs(page, "doctor");
  await page.goto(`/doctor/inpatients/${a!.admissionId}`);
  await pageShown(page);
  await expect(panel(page, "Treating Consultant").locator("header")).toContainText(treating.first);
  await expect(movesPanel(page).locator('[data-movement="consultant"]')).toHaveCount(2);
  // A medicine prescribed on the ward after the change back: under the first consultant again.
  await prescribe(page, WARD_DRUG_AFTER, /^Prescriptions$/);

  // The laboratory collects, enters and releases the test ordered between the changes.
  await signInAs(page, "lab");
  await page.goto("/lab");
  await pageShown(page);
  const awaiting = panel(page, "Awaiting Collection").getByRole("row").filter({ hasText: a!.uhid }).filter({ hasText: labBetween });
  await expect(awaiting).toHaveCount(1);
  await awaiting.getByRole("button", { name: "Collect" }).click();
  await expect(page.getByText("Sample collected.").first()).toBeVisible();
  await page.goto("/lab/results");
  await pageShown(page);
  const bench = panel(page, /Samples on the Bench/).getByRole("row").filter({ hasText: a!.uhid }).filter({ hasText: labBetween });
  await expect(bench).toHaveCount(1);
  await page.goto((await bench.locator('a[href^="/lab/results/"]').first().getAttribute("href"))!);
  await expect(page.getByRole("heading", { name: labBetween, exact: true })).toBeVisible();
  const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
  const numbers = entry.locator('input[type="number"][name^="v_"]');
  for (let i = 0; i < (await numbers.count()); i++) await numbers.nth(i).fill("112");
  const choices = entry.locator('select[name^="v_"]');
  for (let i = 0; i < (await choices.count()); i++) {
    const value = await choices.nth(i).locator("option:not([disabled])").first().getAttribute("value");
    await choices.nth(i).selectOption(value!);
  }
  await entry.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText("Results saved. The report now awaits pathologist release.")).toBeVisible();
  // Release Report asks once, inline (D-43); Confirm releases.
  await releaseReport(page);
  await page.waitForURL(/\/print\/lab-report\/\d+$/);

  // Its referring consultant is the one treating when it was ordered: not the
  // consultant now, nor the one before the first change.
  expect(await docField(page, "Referring Consultant")).toBe(treating.second);
  const labId = page.url().match(/\/print\/lab-report\/(\d+)$/)?.[1] ?? "";

  // Radiology performs and reports the study ordered between the changes: the
  // same referring consultant.
  await signInAs(page, "radiology");
  const worklist = page.getByRole("row").filter({ hasText: IMAGING_HISTORY });
  await expect(worklist).toHaveCount(1);
  const studyId = (await worklist.locator('input[name="orderId"]').getAttribute("value")) ?? "";
  expect(studyId, "the study's order").not.toBe("");
  await worklist.getByRole("button", { name: "Mark Performed" }).click();
  await expect(page.getByText("Study marked as performed.").first()).toBeVisible();
  await page.goto(`/radiology/report/${studyId}`);
  await page.locator("#findings").fill(`Both lung fields clear; no consolidation or effusion (${RUN}).`);
  await page.locator("#impression").fill(`No active lung disease (${RUN}).`);
  const signer = page.locator('select[name="reportedBy"]');
  await signer.selectOption((await signer.locator("option:not([disabled])").first().getAttribute("value"))!);
  // Sign & Report asks once, inline (D-43): once the page's script has taken
  // the button over, the first press asks and Confirm signs.
  const signStep = page.locator("form[data-report-form] [data-confirm-submit]");
  await expect(signStep).toHaveAttribute("data-confirm-submit", "ready");
  await page.getByRole("button", { name: /Sign & Report/ }).click();
  await expect(signStep).toHaveAttribute("data-confirm-submit", "confirming");
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.waitForURL(new RegExp(`/print/radiology-report/${studyId}$`));
  expect(await docField(page, "Referring Consultant")).toBe(treating.second);

  // The prescription still names the consultant who saw the visit, as issued.
  // The stay's medicines fall in three groups in prescribing order, each under
  // the consultant treating when it was prescribed (first, second, first again),
  // numbered on from one group to the next.
  expect(await prescriptionConsultant(page, a!.encounterId)).toEqual(rxIssued);
  const ward = page.locator("[data-stay-consultant]");
  await expect(ward).toHaveCount(3);
  const groups = [
    { consultant: treating.first, drug: WARD_DRUG_BEFORE.name, no: "1" },
    { consultant: treating.second, drug: WARD_DRUG.name, no: "2" },
    { consultant: treating.first, drug: WARD_DRUG_AFTER.name, no: "3" },
  ];
  for (const [i, g] of groups.entries()) {
    const group = ward.nth(i);
    await expect(group).toHaveAttribute("data-stay-consultant", g.consultant);
    await expect(group).toContainText(`Consultant of record: ${g.consultant}`);
    const row = group.getByRole("row").filter({ hasText: g.drug });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("cell").first()).toHaveText(g.no);
  }

  // The patient record's rows agree with the reports they link; its document
  // titles name the visit, not a consultant.
  await page.goto(`/patients/${a!.id}?tab=investigations`);
  const labRow = page.locator(`[data-lab-order="${labId}"]`);
  await expect(labRow).toContainText(labBetween);
  await expect(labRow.getByRole("cell").nth(2)).toHaveText(treating.second);
  const studyRow = page.locator(`[data-imaging-order="${studyId}"]`);
  await expect(studyRow).toContainText(imagingBetween);
  await expect(studyRow.getByRole("cell").nth(3)).toHaveText(treating.second);
  await page.goto(`/patients/${a!.id}?tab=documents`);
  const rxDoc = page.locator(`a[href="/print/prescription/${a!.encounterId}"]`);
  await expect(rxDoc).toHaveCount(1);
  await expect(rxDoc).toContainText("Prescription");
  await expect(rxDoc).toContainText(`${DEPARTMENT} · IPD`);
  await expect(rxDoc).not.toContainText(treating.first);
  // The Prescriptions tab names each medicine's consultant of record, as the print does.
  await page.goto(`/patients/${a!.id}?tab=prescriptions`);
  await recordShown(page);
  const rxRows = panel(page, /^Prescriptions$/).getByRole("row");
  await expect(rxRows.filter({ hasText: WARD_DRUG_BEFORE.name })).toContainText(`${DEPARTMENT} · ${treating.first}`);
  await expect(rxRows.filter({ hasText: WARD_DRUG.name })).toContainText(`${DEPARTMENT} · ${treating.second}`);
  await expect(rxRows.filter({ hasText: WARD_DRUG_AFTER.name })).toContainText(`${DEPARTMENT} · ${treating.first}`);
});

/* ── 6 · Room rent: running, then on the final bill ──────────────────────── */

/** Why the room rent of a day still running is not posted (src/app/actions/billing.ts). */
const DAY_STILL_RUNNING =
  "The room rent of the day still running is posted once its 24 hours are up, or at discharge, so a bed move later in the day is still charged right.";

test("after same-day moves the bill has the days of the stay without them, at the ward of most of the day", async ({ page }) => {
  const a = stays.ward;
  expect(a, "the first patient").toBeTruthy();
  const ward = a!.place.split(" · ")[0];
  const billing = `/billing/${a!.encounterId}`;

  // The stay is open and its day is still running: on the running bill at its
  // ward so far, but never posted, as it can still change with a move.
  await signInAs(page, "billing");
  await page.goto(billing);
  await pageShown(page);
  let unbilled = panel(page, "Unbilled Items");
  const running = unbilled.locator("tr[data-running]");
  await expect(running).toHaveCount(1);
  await expect(running).toContainText(new RegExp(`Room Rent · ${rx(ward)}.* · Day 1`));
  await expect(running).toContainText("Running");
  await expect(running.getByRole("button")).toHaveCount(0);
  await expect(page.locator("[data-running-note]")).toBeVisible();
  // Posted on its own (a crafted request): refused, nothing posted.
  const postField = await actionFieldOf(unbilled.locator('form:has(input[name="sourceKind"])').first(), "the Post form's action field");
  const [sourceKind, ...sourceId] = (await running.getAttribute("data-source"))!.split(":");
  expect(sourceKind).toBe("bed_day");
  expect(
    await crafted(page, billing, postField, { encounterId: a!.encounterId, sourceKind, sourceId: sourceId.join(":") })
  ).toBe(`Not posted. ${DAY_STILL_RUNNING}`);
  // Post All posts everything else and leaves the running day listed.
  await page.goto(billing);
  await pageShown(page);
  await panel(page, "Unbilled Items").getByRole("button", { name: /^Post All/ }).click();
  await expect(page.getByText(`Charges posted to the bill. ${DAY_STILL_RUNNING}`)).toBeVisible();
  unbilled = panel(page, "Unbilled Items");
  await expect(unbilled.locator("tr[data-running]")).toHaveCount(1);
  await expect(unbilled.getByRole("button", { name: /^Post All/ })).toHaveCount(0);
  await expect(panel(page, /^Posted Charges/).getByRole("row").filter({ hasText: /Room Rent · / })).toHaveCount(0);

  // The doctor discharges the patient.
  await signInAs(page, "doctor");
  const chart = `/doctor/inpatients/${a!.admissionId}`;
  await page.goto(chart);
  await pageShown(page);
  const consultantField = await actionFieldOf(panel(page, "Treating Consultant").locator("form[data-consultant-form]"), "the change form's action field");
  const consultantNow = await panel(page, "Treating Consultant").locator('input[name="fromConsultantId"]').inputValue();
  const discharge = panel(page, /^Discharge$/);
  await discharge.locator('select[name="dischargeType"]').selectOption({ index: 1 });
  await fillRemainingRequired(discharge.locator("form"), "Recovered, afebrile and ambulant.");
  await discharge.getByRole("button", { name: /Complete Discharge/ }).click();
  await page.waitForURL(/\/print\/discharge-summary\/\d+$/);

  // A discharged stay: no consultant change, no move.
  expect(
    await crafted(page, chart, consultantField, {
      admissionId: a!.admissionId,
      fromConsultantId: consultantNow,
      toConsultantId: consultantNow === "1" ? "2" : "1",
      reason: "Patient or family request",
      returnTo: chart,
    })
  ).toMatch(/^Not changed\. This stay has ended/);
  await signInAs(page, "nurse");
  await page.goto(`/beds/${firstMove.bedId}`);
  await pageShown(page);
  await expect(page.locator("form[data-transfer-form]")).toHaveCount(0);
  await page.goto("/beds");
  await pageShown(page);
  const vacantHref = await page.locator('a[href^="/beds/"][title$=" · Vacant"]').first().getAttribute("href");
  await page.goto(`/nurse/inpatients/${stays.desk!.admissionId}`);
  await pageShown(page);
  const moveField = await actionFieldOf(page.locator("form[data-transfer-form]"), "the move form's action field");
  expect(
    await crafted(page, `/nurse/inpatients/${a!.admissionId}`, moveField, {
      admissionId: a!.admissionId,
      fromBedId: firstMove.bedId,
      toBedId: vacantHref!.split("/").pop()!,
      reason: "Clinical need",
    })
  ).toMatch(/^Not moved\. This stay has ended/);

  // Billing: one 24-hour block (the stay is a few hours long), charged at the
  // ward of admission, where the patient spent nearly all of it; the moves
  // added no day. Discharged, the day has ended and is posted.
  await signInAs(page, "billing");
  await page.goto(billing);
  await pageShown(page);
  const roomRows = panel(page, "Unbilled Items").getByRole("row").filter({ hasText: /Room Rent · / });
  await expect(roomRows).toHaveCount(1);
  await expect(panel(page, "Unbilled Items").locator("tr[data-running]")).toHaveCount(0);
  await expect(page.locator("[data-running-note]")).toHaveCount(0);
  await expect(roomRows.first()).toContainText(new RegExp(`Room Rent · ${rx(ward)}.* · Day 1`));
  expect(rupees(await roomRows.first().locator("td").nth(3).innerText())).toBe(a!.rate);
  await expect(page.getByText(/^1 bed-day$/)).toBeVisible();
  await expect(page.getByText(/each day at its ward/)).toBeVisible();

  await page.getByRole("button", { name: /^Post All/ }).click();
  await expect(page.getByText("All pending charges posted to the bill.")).toBeVisible();
  await page.getByRole("button", { name: "Generate Final Bill" }).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${a!.encounterId}$`));
  // The line itself ("Room Rent · <ward> · Day 1"), not the category's heading or subtotal row.
  const printed = page.locator("tbody tr").filter({ hasText: /Room Rent · / });
  await expect(printed).toHaveCount(1);
  await expect(printed).toContainText(ward);
  await expect(printed).toContainText(`₹${a!.rate.toLocaleString("en-IN")}`);
});
