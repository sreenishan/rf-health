import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { RUN, bookWalkIn, loginName, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown, rowFor } from "./support/ui";

/**
 * D-42 (owner decision A; UI-44): on the doctor's OPD Queue (/doctor) and
 * Inpatients (/doctor/inpatients) the signed-in doctor's own patients say
 * "You" beside the consultant. Display only: both lists still show every
 * consultant's patients (the owner kept "everyone").
 *
 *  1. A visit booked with the doctor's own consultant shows the marker
 *     (`[data-you]`, the word "You") in its row; a visit with another
 *     consultant does not, and stays on the queue.
 *  2. The doctor's Inpatients list marks the doctor's own stays the same way
 *     (read-only: the demo data's stays).
 *  3. The administrator, who is no consultant, sees no marker on either list.
 *  4. The rule in the source: the row is the doctor's when the visit's
 *     consultant is the login's own consultant (`user.consultantId`), and the
 *     marker renders from that flag only.
 *
 * WRITES DATA (two patients, two walk-in visits): run it on a disposable copy.
 */

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..");
const OWN_DEPARTMENT = "General Medicine";
const OTHER_DEPARTMENT = "Orthopaedics";

let doctorName = "";
let own: Registered | null = null;
let other: Registered;

test("set up: one visit with the doctor's own consultant, one with another", async ({ page }) => {
  doctorName = await loginName(page, "doctor");
  await signInAs(page, "front_desk");

  other = await registerPatient(page, {
    name: `Gopalakrishnan Venkataraman ${RUN.slice(-4)}`,
    age: "58",
    sex: "Male",
    phone: `71${RUN}`,
    address: "No. 8, Temple Street, Mylapore, Chennai 600004",
  });
  const booked = await bookWalkIn(page, other.id, OTHER_DEPARTMENT);
  expect(booked.consultantName, "the other visit is not the doctor's").not.toBe(doctorName);

  const mine = await registerPatient(page, {
    name: `Saraswathi Narayanan ${RUN.slice(-4)}`,
    age: "47",
    sex: "Female",
    phone: `72${RUN}`,
    address: "Flat 4B, Lake View Apartments, Velachery, Chennai 600042",
  });
  // The demo doctor is General Medicine's consultant (the seed). Off duty today,
  // the marker has no row to sit on and the check below is skipped, not failed.
  await page.goto(`/patients/${mine.id}/book-opd?department=${encodeURIComponent(OWN_DEPARTMENT)}`);
  const offered = page
    .getByRole("row")
    .filter({ has: page.locator('input[name="consultantId"]:not([disabled])') })
    .filter({ hasText: doctorName });
  if ((await offered.count()) > 0) {
    await bookWalkIn(page, mine.id, OWN_DEPARTMENT, doctorName);
    own = mine;
  }
  test.info().annotations.push({ type: "own visit", description: own ? "booked" : "doctor off duty, skipped" });
});

test("the doctor's own row says You; another consultant's row does not", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto("/doctor");
  await pageShown(page);

  const theirs = rowFor(page, other.uhid);
  await expect(theirs).toHaveCount(1);
  await expect(theirs.locator("[data-you]")).toHaveCount(0);

  test.skip(own === null, "the doctor's own consultant is not offered for booking today");
  const mine = rowFor(page, own!.uhid);
  await expect(mine).toHaveCount(1);
  await expect(mine.locator("[data-you]")).toHaveText("You");
  await expect(mine).toContainText(doctorName);
});

test("Inpatients: the doctor's own stays say You, every other consultant's do not", async ({ page }) => {
  // Read-only: the stays already in the demo data. A stay is the doctor's when
  // its consultant is the doctor's own consultant, whose name is the login's.
  if (!doctorName) doctorName = await loginName(page, "doctor");
  await signInAs(page, "doctor");
  await page.goto("/doctor/inpatients");
  await pageShown(page);
  const stays = page.getByRole("row").filter({ has: page.getByRole("link", { name: "Open Chart" }) });
  for (const stay of await stays.all()) {
    const text = await stay.innerText();
    await expect(stay.locator("[data-you]"), text).toHaveCount(text.includes(doctorName) ? 1 : 0);
  }
});

test("the administrator sees no You marker", async ({ page }) => {
  await signInAs(page, "admin");
  for (const list of ["/doctor", "/doctor/inpatients"]) {
    await page.goto(list);
    await pageShown(page);
    await expect(page.locator("[data-you]"), list).toHaveCount(0);
  }
});

test("the rule: the visit's consultant is the login's own consultant", () => {
  const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");
  const queue = read("src/app/(app)/doctor/page.tsx");
  // The queue's read is shared with the doctor's dashboard (doctor/_lib/queue.ts).
  expect(read("src/app/(app)/doctor/_lib/queue.ts")).toContain("consultantId: encounter.consultantId,");
  expect(queue).toContain(
    "const mine = (r: (typeof rows)[number]) => user.consultantId !== null && r.consultantId === user.consultantId;"
  );
  expect(queue).toContain("offered: offeredFor(r), mine: mine(r) }))}");
  const table = read("src/app/(app)/doctor/_components/queue-table.tsx");
  // In the table the marker sits under the name (it adds no column width); the rule is the same.
  expect(table).toMatch(/\{r\.mine && \(\s*<YouMarker className="[^"]*" \/>\s*\)\}/);

  // The doctor's other list, Inpatients, by the same rule.
  const inpatients = read("src/app/(app)/doctor/inpatients/page.tsx");
  expect(inpatients).toContain("consultantId: encounter.consultantId,");
  expect(inpatients).toContain(
    "const mine = (r: (typeof list)[number]) => user.consultantId !== null && r.consultantId === user.consultantId;"
  );
  expect(inpatients).toContain("{mine(r) && <YouMarker />}");
});
