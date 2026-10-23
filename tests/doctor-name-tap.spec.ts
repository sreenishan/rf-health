import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { RUN, bookWalkIn, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown, rowFor } from "./support/ui";

/**
 * D-36 (owner decision A, CD-2 / D3-2), the doctor's half: on the doctor's
 * OPD Queue (/doctor), tapping the name of a patient not yet seen does what
 * the row's Open Consultation button does: the visit is marked In
 * Consultation and the consultation opens. Before, the name opened the
 * consultation and left the patient "Waiting", so the board, the other
 * queues and a red case's critical alert kept calling them waiting while
 * they were with the doctor.
 *
 *  1. The name is still the row's first link, to /doctor/consult/<id>
 *     (opd-queue-redesign.spec.ts holds the same hook).
 *  2. As the doctor, a click on a waiting patient's name opens that visit's
 *     consultation, and the queue then shows the visit In Consultation.
 *  3. The administrator, who may not open a consultation (D-09), opens the
 *     visit by the name and its status does not move.
 *  4. The rule in the source: the name posts openConsultation exactly when
 *     the row offers Open Consultation (the doctor, a visit before
 *     Consulted); a click meant for a new tab or window only opens the
 *     address; the server action, its role check and its forward-only status
 *     move are unchanged.
 *
 * The nurse's half (a waiting name opens Record Vitals) is on /nurse
 * (tests/nurse-name-tap.spec.ts, Wave 3 T2).
 *
 * WRITES DATA (two patients, two walk-in visits, one consultation opened):
 * run it on a disposable copy.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");

let tapped: Registered;
let looked: Registered;

test("set up: two waiting walk-ins on today's queue", async ({ page }) => {
  await signInAs(page, "front_desk");
  tapped = await registerPatient(page, {
    name: `Bhuvaneswari Chandrasekaran ${RUN.slice(-4)}`,
    age: "63",
    sex: "Female",
    phone: `73${RUN}`,
    address: "No. 21, North Car Street, Thanjavur 613001",
  });
  await bookWalkIn(page, tapped.id, DEPARTMENT);
  looked = await registerPatient(page, {
    name: `Arumugam Subramanian ${RUN.slice(-4)}`,
    age: "52",
    sex: "Male",
    phone: `74${RUN}`,
    address: "Plot 9, Gandhi Nagar, Vellore 632006",
  });
  await bookWalkIn(page, looked.id, DEPARTMENT);
});

test("the doctor's tap on a waiting name marks the visit In Consultation and opens it", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto("/doctor");
  await pageShown(page);
  const row = rowFor(page, tapped.uhid);
  await expect(row).toHaveCount(1);
  await expect(row.getByText("Waiting", { exact: true })).toBeVisible();

  const id = (await row.locator("[data-close-visit]").getAttribute("data-close-visit")) ?? "";
  expect(id).toMatch(/^\d+$/);
  const name = row.getByRole("link").first();
  await expect(name).toHaveText(tapped.name);
  await expect(name).toHaveAttribute("href", `/doctor/consult/${id}`);

  await name.click();
  await page.waitForURL(new RegExp(`/doctor/consult/${id}$`));
  await pageShown(page);

  await page.goto("/doctor");
  await pageShown(page);
  await expect(rowFor(page, tapped.uhid).getByText("In Consultation", { exact: true })).toBeVisible();
  await expect(rowFor(page, tapped.uhid).getByText("Waiting", { exact: true })).toHaveCount(0);
});

test("the administrator's tap opens the visit and leaves it Waiting", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/doctor");
  await pageShown(page);
  const row = rowFor(page, looked.uhid);
  await expect(row.getByRole("button", { name: "Open Consultation" })).toHaveCount(0);
  const name = row.getByRole("link").first();
  await expect(name).toHaveText(looked.name);
  const href = (await name.getAttribute("href")) ?? "";
  expect(href).toMatch(/^\/doctor\/consult\/\d+$/);

  await name.click();
  await page.waitForURL(new RegExp(`${href}$`));
  await pageShown(page);

  await page.goto("/doctor");
  await pageShown(page);
  await expect(rowFor(page, looked.uhid).getByText("Waiting", { exact: true })).toBeVisible();
});

test("the name posts openConsultation exactly when the row offers Open Consultation", () => {
  const table = read("src/app/(app)/doctor/_components/queue-table.tsx");
  expect(table).toContain('import { OpenConsultationLink } from "@/components/open-consultation-link";');
  expect(table).toMatch(
    /<OpenConsultationLink\s+encounterId=\{r\.id\}\s+marksInConsultation=\{consults && !done\}/
  );
  // The row's button is offered on the same two facts.
  expect(table).toContain("<QueueRowActions encounterId={r.id} done={done} consults={consults} offered={r.offered} />");
  expect(read("src/app/(app)/doctor/_components/queue-badges.tsx")).toContain(
    '{done ? "View Note" : "Open Consultation"}'
  );

  const link = read("src/components/open-consultation-link.tsx");
  expect(link).toContain('import { openConsultation } from "@/app/actions/clinical";');
  expect(link).toContain("href={`/doctor/consult/${encounterId}`}");
  // A click for a new tab or window, or one already handled, only opens the address.
  expect(link).toContain(
    "if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;"
  );
  expect(link).toContain('fd.set("encounterId", String(encounterId));');

  // The action itself is unchanged: the doctor only, a forward-only move, then the consultation.
  const action = read("src/app/actions/clinical.ts");
  expect(action).toMatch(
    /export async function openConsultation\(fd: FormData\) \{\s*await authorize\(\["doctor"\], "openConsultation"\);\s*const encounterId = num\(fd, "encounterId"\);\s*await setStatus\(db, encounterId, "in_consultation"\);\s*revalidatePath\("\/doctor"\);\s*redirect\(`\/doctor\/consult\/\$\{encounterId\}`\);\s*\}/
  );
});
