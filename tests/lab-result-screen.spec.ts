import { expect, test, type Page, type Request } from "@playwright/test";
import { panel, rx } from "./support/ui";
import {
  RUN,
  bookWalkIn,
  loginName,
  openConsultation,
  orderInvestigation,
  registerPatient,
  signInAs,
  type Registered,
} from "./support/journey";
import { releaseForm, releaseStep } from "./support/lab-release";

/**
 * Wave 5, track 2: the lab result screen (/lab/results/[labOrderId]), in the
 * browser. The rules over the source are tests/lab-result-screen-rules.spec.ts.
 *
 *  1. D-43 (owner decision A): Release Report asks once, inline, before it
 *     releases, with what it releases and as whom ("Release 1 result (1
 *     outside range, 1 critical) as <the lab login>?"). The first press, by
 *     mouse or by keyboard, posts nothing and leaves the page as it was;
 *     focus goes to Back. Back, and Escape inside the question, put the
 *     button back with focus on it. Confirm releases: the printed report.
 *
 * WRITES DATA (one patient, one OPD visit, one blood sugar collected, entered
 * past the panic limit and released): run it against a disposable server, or
 * reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const RBS = "Random Blood Sugar (RBS)";
const GLUCOSE = "Blood Glucose, Random";

let patient: Registered | undefined;
let labName = "";
let rbsId = "";

async function openOrder(page: Page, id: string) {
  await page.goto(`/lab/results/${id}`);
  await expect(page.getByRole("heading", { name: RBS, exact: true })).toBeVisible();
}

/** The POSTs sent to the page's own path while `run` runs, and for a moment after. */
async function postsDuring(page: Page, run: () => Promise<void>): Promise<string[]> {
  const path = new URL(page.url()).pathname;
  const posts: string[] = [];
  const seen = (r: Request) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === path) posts.push(r.url());
  };
  page.on("request", seen);
  try {
    await run();
    await page.waitForTimeout(1_500);
  } finally {
    page.off("request", seen);
  }
  return posts;
}

test("a blood sugar past the panic limit, collected and entered by the lab", async ({ page }) => {
  labName = await loginName(page, "lab");

  await signInAs(page, "front_desk");
  patient = await registerPatient(page, {
    name: `Vasanthi Arumugam ${RUN}`,
    age: "52",
    sex: "Female",
    phone: `96${RUN}`,
    address: "No. 4, Gandhi Street, Adyar, Chennai 600020",
  });
  await bookWalkIn(page, patient.id, DEPARTMENT);

  await signInAs(page, "doctor");
  await openConsultation(page, patient.uhid, DEPARTMENT);
  await orderInvestigation(page, "lab", new RegExp(`^${rx(RBS)}\\s*·`));

  await signInAs(page, "lab");
  const toCollect = panel(page, "Awaiting Collection").getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: RBS });
  await expect(toCollect, "the blood sugar awaits collection").toHaveCount(1);
  await toCollect.getByRole("button", { name: "Collect" }).click();
  await expect(page.getByText("Sample collected.").first()).toBeVisible();
  await page.goto("/lab/results");
  const bench = panel(page, /Samples on the Bench/).getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: RBS });
  rbsId = ((await bench.locator('a[href^="/lab/results/"]').getAttribute("href")) ?? "").match(/\/lab\/results\/(\d+)$/)?.[1] ?? "";
  expect(rbsId, "the blood sugar on the bench").not.toBe("");

  await openOrder(page, rbsId);
  const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
  // 45 mg/dL: past the panic limit, so one result, outside range and critical.
  await entry.locator('input[name="v_0"]').fill("45");
  await entry.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText("Results saved. The report now awaits pathologist release.")).toBeVisible();
});

test("D-43: Release Report asks once, inline, with what it releases; Back and Escape return; Confirm releases", async ({
  page,
}) => {
  await signInAs(page, "lab");
  await openOrder(page, rbsId);
  const form = releaseForm(page);
  const step = releaseStep(page);
  const button = form.getByRole("button", { name: "Release Report", exact: true });
  const question = form.getByRole("group", { name: `Release 1 result (1 outside range, 1 critical) as ${labName}?` });
  const confirm = form.getByRole("button", { name: "Confirm", exact: true });
  const back = form.getByRole("button", { name: "Back", exact: true });
  await expect(step, "the page's script has the button").toHaveAttribute("data-confirm-submit", "ready");

  // The first press asks: the question with Confirm and Back, focus on Back. Nothing is posted.
  const here = page.url();
  const sent = await postsDuring(page, async () => {
    await button.click();
    await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  });
  expect(sent, "the first press sends nothing").toEqual([]);
  expect(page.url(), "the page stays").toBe(here);
  await expect(question).toBeVisible();
  await expect(confirm).toBeVisible();
  await expect(back).toBeFocused();
  await expect(button, "the button gives way to the question").toHaveCount(0);

  // Back: the button again, with focus on it. Still not released.
  await back.click();
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  await expect(button).toBeFocused();
  await expect(question).toHaveCount(0);
  await expect(page.getByText("Not yet released", { exact: true })).toBeVisible();

  // Escape inside the question does the same.
  await button.click();
  await expect(back).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  await expect(button).toBeFocused();

  // From the keyboard the first press asks too: Enter on the button never releases at once.
  const byKey = await postsDuring(page, async () => {
    await button.press("Enter");
    await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  });
  expect(byKey, "Enter on the button sends nothing").toEqual([]);
  await expect(question).toBeVisible();

  // Confirm releases: the printed report.
  await confirm.click();
  await page.waitForURL(new RegExp(`/print/lab-report/${rbsId}$`));
  await expect(page.locator(`[data-result-row="${GLUCOSE}"]`)).toContainText("45");

  // Released: the screen says by whom, and offers no release any more.
  await openOrder(page, rbsId);
  await expect(panel(page, /^Release$/)).toContainText(`by ${labName}`);
  await expect(releaseForm(page)).toHaveCount(0);
});
