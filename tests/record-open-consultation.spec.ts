import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { RUN, bookWalkIn, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown, rowFor } from "./support/ui";

/**
 * D-36 (owner decision A), the patient record's half: the record's Right Now
 * "Open Consultation" does what the OPD Queue's Open Consultation and the
 * queue's name do (tests/doctor-name-tap.spec.ts). For the doctor, on a visit
 * not yet seen, it marks the visit In Consultation and opens the
 * consultation; before, it opened the consultation and left the patient
 * "Waiting" on every board and queue. The decision sheet schedules it after
 * Waves 2 and 3 (release step 2): Wave 2 rewrote the record, Wave 3 made the
 * shared OpenConsultationLink.
 *
 *  1. As the doctor, Right Now's Open Consultation still links to the visit's
 *     consultation; a click opens it, and the visit then reads In
 *     Consultation on the record and on the OPD Queue.
 *  2. The administrator, who may not open a consultation (D-09), gets View
 *     Visit to the same address; a click opens it and the visit stays
 *     Waiting.
 *  3. The rule in the source: the record posts openConsultation on exactly
 *     the queue's two facts (the role may run openConsultation; the visit is
 *     before Consulted), through the shared OpenConsultationLink.
 *
 * WRITES DATA (two patients, two walk-in visits, one consultation opened):
 * run it on a disposable copy.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");

let opened: Registered;
let viewed: Registered;

test("set up: two waiting walk-ins", async ({ page }) => {
  await signInAs(page, "front_desk");
  opened = await registerPatient(page, {
    name: `Kalaivani Ramasamy ${RUN.slice(-4)}`,
    age: "47",
    sex: "Female",
    phone: `75${RUN}`,
    address: "No. 4, East Main Street, Kumbakonam 612001",
  });
  await bookWalkIn(page, opened.id, DEPARTMENT);
  viewed = await registerPatient(page, {
    name: `Senthilkumar Palanisamy ${RUN.slice(-4)}`,
    age: "58",
    sex: "Male",
    phone: `76${RUN}`,
    address: "12/3, Bazaar Road, Karur 639001",
  });
  await bookWalkIn(page, viewed.id, DEPARTMENT);
});

test("the doctor's Open Consultation on the record marks the visit In Consultation and opens it", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/patients/${opened.id}`);
  await pageShown(page);
  const main = page.locator("#main-content");
  await expect(main.getByText("Waiting", { exact: true }).first()).toBeVisible();

  const open = main.getByRole("link", { name: "Open Consultation", exact: true });
  await expect(open).toHaveCount(1);
  const href = (await open.getAttribute("href")) ?? "";
  expect(href).toMatch(/^\/doctor\/consult\/\d+$/);

  await open.click();
  await page.waitForURL(new RegExp(`${href}$`));
  await pageShown(page);

  await page.goto(`/patients/${opened.id}`);
  await pageShown(page);
  await expect(main.getByText("In Consultation", { exact: true }).first()).toBeVisible();

  await page.goto("/doctor");
  await pageShown(page);
  await expect(rowFor(page, opened.uhid).getByText("In Consultation", { exact: true })).toBeVisible();
  await expect(rowFor(page, opened.uhid).getByText("Waiting", { exact: true })).toHaveCount(0);
});

test("the administrator's View Visit opens the visit and leaves it Waiting", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto(`/patients/${viewed.id}`);
  await pageShown(page);
  const main = page.locator("#main-content");
  await expect(main.getByRole("link", { name: "Open Consultation", exact: true })).toHaveCount(0);
  const view = main.getByRole("link", { name: "View Visit", exact: true });
  await expect(view).toHaveCount(1);
  const href = (await view.getAttribute("href")) ?? "";
  expect(href).toMatch(/^\/doctor\/consult\/\d+$/);

  await view.click();
  await page.waitForURL(new RegExp(`${href}$`));
  await pageShown(page);

  await page.goto(`/patients/${viewed.id}`);
  await pageShown(page);
  await expect(main.getByText("Waiting", { exact: true }).first()).toBeVisible();
  await expect(main.getByText("In Consultation", { exact: true })).toHaveCount(0);
});

test("the record marks the visit on the queue's two facts, through the shared link", () => {
  const record = read("src/app/(app)/patients/[id]/page.tsx");
  expect(record).toContain('import { OpenConsultationLink } from "@/components/open-consultation-link";');
  expect(record).toContain('const opensConsultation = canAct(me.role, "openConsultation");');
  expect(record).toMatch(
    /<OpenConsultationLink\s+encounterId=\{activeOpd\.id\}\s+marksInConsultation=\{opensConsultation && !pastConsultation\(activeOpd\.status\)\}/
  );
  // "Before Consulted" is the OPD Queue's own test (doctor/_components/queue-table.tsx).
  expect(record).toMatch(
    /ENCOUNTER_STATUS_ORDER\.indexOf\(status as EncounterStatus\) >= ENCOUNTER_STATUS_ORDER\.indexOf\("consulted"\)/
  );
  expect(read("src/app/(app)/doctor/_components/queue-table.tsx")).toMatch(
    /ENCOUNTER_STATUS_ORDER\.indexOf\(r\.status as EncounterStatus\) >=\s*ENCOUNTER_STATUS_ORDER\.indexOf\("consulted"\)/
  );
  expect(read("src/app/(app)/doctor/page.tsx")).toContain('const consults = canAct(user.role, "openConsultation");');
});
