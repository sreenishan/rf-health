import { expect, test, type Page } from "@playwright/test";
import { ENCOUNTER_STATUS } from "../src/lib/constants";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs } from "./support/journey";
import { fillRemainingRequired, pageShown } from "./support/ui";

/**
 * Owner decision, 20 Oct 2026: Enter never submits an unsigned consultation
 * note. The browser submits a form when Enter is pressed in a one-line field
 * by pressing the form's first submit button, and on the unsigned note that
 * was Sign & Advise Admission: Enter in Duration or CNS signed the note and
 * advised admission. The note now opens on a disabled default button, so
 * Enter sends nothing; the doctor clicks Sign & Save Note or Sign & Advise
 * Admission, and both still work.
 *
 * WRITES DATA: one patient registered, one OPD visit booked, one note signed.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const STATUS_LABELS = Object.values(ENCOUNTER_STATUS);

/** The visit's status as the patient banner shows it. */
async function visitStatus(page: Page): Promise<string> {
  const banner = page.locator("[data-patient-banner]");
  for (const label of STATUS_LABELS) {
    if ((await banner.getByText(label, { exact: true }).count()) > 0) return label;
  }
  return "";
}

test("Enter in a one-line field of an unsigned note sends nothing; Enter in a box adds a line; Sign & Save Note still signs", async ({
  page,
}) => {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, {
    name: `Senthil Kumaran ${RUN}`,
    age: "44",
    sex: "Male",
    phone: `86${RUN}`,
    address: "No. 21, Nehru Street, Anna Nagar, Chennai 600040",
  });
  await bookWalkIn(page, patient.id, DEPARTMENT);

  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  const here = `/doctor/consult/${encounterId}`;
  await pageShown(page);
  const statusBefore = await visitStatus(page);
  expect(statusBefore, "the visit's status is on the banner").not.toBe("");
  expect(statusBefore).not.toBe(ENCOUNTER_STATUS.admission_advised);

  const form = noteForm(page);
  await expect(page.getByText("Unsigned draft", { exact: true })).toBeVisible();
  // The form's first submit button (the one Enter would press) is disabled
  // and out of sight; the two Sign buttons come after it. (Soft, so a failure
  // here still goes on to show what Enter does.)
  expect.soft(
    await form.evaluate((f) => {
      const submits = [...(f as HTMLFormElement).elements].filter(
        (el): el is HTMLButtonElement => el instanceof HTMLButtonElement && el.type === "submit"
      );
      return submits.map((b) => (b.disabled ? "(disabled)" : (b.textContent ?? "").trim()));
    })
  ).toEqual(["(disabled)", "Sign & Advise Admission", "Sign & Save Note"]);

  // Every required field filled, so nothing but the button stands between
  // Enter and a signed note.
  const complaint = form.getByRole("textbox", { name: /^Chief Complaint( \(required\))?$/ });
  await complaint.fill("Fever with body ache");
  await form.getByRole("textbox", { name: /^Provisional Diagnosis( \(required\))?$/ }).fill("Acute febrile illness, likely viral");
  await fillRemainingRequired(form, "Within normal limits");

  // Anything posted to this screen (a server action, or a form sent without JavaScript).
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === here) posts.push(r.url());
  });

  const enterSendsNothing = async (what: string) => {
    await page.waitForTimeout(1_500);
    expect(posts, `Enter in ${what} sent nothing`).toEqual([]);
    expect(new URL(page.url()).pathname, `Enter in ${what} left the note open`).toBe(here);
  };
  const duration = form.getByRole("textbox", { name: "Duration", exact: true });
  await duration.fill("3 days");
  await duration.press("Enter");
  await enterSendsNothing("Duration");
  const cns = form.getByRole("textbox", { name: "Central Nervous System (CNS)", exact: true });
  await cns.fill("No focal neurological deficit");
  await cns.press("Enter");
  await enterSendsNothing("CNS");

  // Enter in a box (a textarea) still starts a new line.
  await complaint.click();
  await complaint.press("End");
  await complaint.press("Enter");
  await complaint.pressSequentially("for three days");
  await expect(complaint).toHaveValue("Fever with body ache\nfor three days");

  await enterSendsNothing("Chief Complaint");
  await expect(page.getByText("Unsigned draft", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Signed by /)).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Sign & Save Note" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Sign & Advise Admission" })).toBeVisible();
  // What is typed is kept in the open note.
  await expect(duration).toHaveValue("3 days");
  await expect(cns).toHaveValue("No focal neurological deficit");

  // From the server: still unsigned, and no admission advised.
  await page.reload();
  await pageShown(page);
  await expect(page.getByText("Unsigned draft", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Signed by /)).toHaveCount(0);
  expect(await visitStatus(page), "the visit has not moved on").toBe(statusBefore);
  await expect(page.getByText(/Admission advised/i)).toHaveCount(0);

  // Clicking Sign & Save Note still signs the note, as before.
  await complaint.fill("Fever with body ache\nfor three days");
  await form.getByRole("textbox", { name: /^Provisional Diagnosis( \(required\))?$/ }).fill("Acute febrile illness, likely viral");
  await fillRemainingRequired(form, "Within normal limits");
  await form.getByRole("button", { name: "Sign & Save Note" }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();
  await expect(page.getByText("Unsigned draft", { exact: true })).toHaveCount(0);
  expect(posts.length, "the click posted the note").toBeGreaterThan(0);
  const statusAfter = await visitStatus(page);
  expect(statusAfter, "signing alone advises no admission").not.toBe(ENCOUNTER_STATUS.admission_advised);
  expect(statusAfter).toBe(ENCOUNTER_STATUS.consulted);
});
