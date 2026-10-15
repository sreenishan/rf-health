import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown, panel, rx } from "./support/ui";
import { RUN, signInAs } from "./support/journey";
import { fmtDate } from "../src/lib/utils";

/**
 * Goods inward on Stock on Hand (GAP-003).
 *
 * 1. The Receive Batch form opens with no drug chosen and no expiry: both are
 *    read off the pack, and the browser asks for them. The first expiry the
 *    date field offers is tomorrow.
 * 2. Past the browser's own checks, the server refuses a batch with no drug,
 *    a drug not in the master, no batch number, a quantity outside 1 to
 *    2,147,483,647, no expiry, an impossible date, or an expiry today or
 *    earlier, and writes nothing.
 * 3. A real receipt lands once (a double click sends it once) and is listed
 *    under its drug with the expiry that was entered; the form is empty again.
 * 4. A crafted post of the form is refused for a role that may not receive
 *    stock, and writes nothing; the same post from the pharmacist reaches the
 *    server's expiry check.
 *
 * WRITES DATA (run on a disposable copy): one Cetirizine batch.
 */

test.describe.configure({ mode: "serial" });

/** A seeded drug-master item and its line in the drug list. */
const DRUG = "Tab. Cetirizine";
const OPTION = "Tab. Cetirizine 10mg · Tablet";

/** `YYYY-MM-DD` in India, `days` from today: the server's calendar (TZ pinned to Asia/Kolkata). */
function istDay(days: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + days * 86_400_000));
}

/** How the ledger prints a `YYYY-MM-DD` expiry ("15 Oct 2027"). */
function shown(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return fmtDate(new Date(y, m - 1, d, 12));
}

const form = (page: Page): Locator => panel(page, /^Receive Batch$/).locator("form");
const drugSelect = (page: Page) => form(page).locator('select[name="drugId"]');
const batchInput = (page: Page) => form(page).locator('input[name="batchNo"]');
const qtyInput = (page: Page) => form(page).locator('input[name="qty"]');
const expiryInput = (page: Page) => form(page).locator('input[name="expiryAt"]');
const receive = (page: Page) => form(page).getByRole("button", { name: "Receive Into Store" });

/** The ledger rows that list a batch number (unique to this run). */
const ledgerRows = (page: Page, batchNo: string) =>
  panel(page, /Drug Master & Batches/).getByRole("row").filter({ hasText: new RegExp(`\\b${rx(batchNo)}\\b`) });

/** The ledger rows in the drug's own block: its line and one per batch (not the "no batch yet" note). */
const drugBlockRows = (page: Page) =>
  panel(page, /Drug Master & Batches/)
    .locator("tbody")
    .filter({ has: page.locator("tr:first-child > td:first-child", { hasText: new RegExp(`^${rx(DRUG)}`) }) })
    .getByRole("row")
    .filter({ hasNotText: /No batch has ever been received/ });

async function openStock(page: Page): Promise<void> {
  await page.goto("/pharmacy/stock");
  await pageShown(page);
  await expect(form(page)).toBeVisible();
  // Typed before hydration, a value can be lost when React takes the form over.
  await page.waitForLoadState("networkidle");
}

test("the form opens with no drug and no expiry, and the browser asks for both", async ({ page }) => {
  await signInAs(page, "pharmacy");
  await openStock(page);

  await expect(drugSelect(page)).toHaveValue("");
  await expect(drugSelect(page)).toHaveAttribute("required", "");
  const placeholder = drugSelect(page).locator("option").first();
  await expect(placeholder).toHaveText("Choose a drug…");
  await expect(placeholder).toHaveAttribute("value", "");
  await expect(placeholder).toBeDisabled();
  await expect(drugSelect(page).locator("option", { hasText: OPTION })).toHaveCount(1);

  await expect(expiryInput(page)).toHaveValue("");
  await expect(expiryInput(page)).toHaveAttribute("required", "");
  await expect(expiryInput(page)).toHaveAttribute("min", istDay(1));

  await expect(batchInput(page)).toHaveValue("");
  await expect(qtyInput(page)).toHaveValue("");
  await expect(qtyInput(page)).toHaveAttribute("max", "2147483647");

  // Sent untouched, the browser stops it at the empty drug: nothing is posted.
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/pharmacy/stock") posts.push(r.url());
  });
  await receive(page).click();
  expect(await drugSelect(page).evaluate((el: HTMLSelectElement) => el.validity.valueMissing)).toBe(true);

  // Drug, batch and quantity filled, the browser still asks for the expiry.
  await drugSelect(page).selectOption({ label: OPTION });
  await batchInput(page).fill(`CTZ${RUN}X`);
  await qtyInput(page).fill("100");
  await receive(page).click();
  expect(await expiryInput(page).evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
  expect(posts, "nothing was posted").toEqual([]);
  await expect(page).toHaveURL(/\/pharmacy\/stock$/);
});

type Attempt = {
  /** The drug list label, "" for none, or a crafted id not in the master. */
  drug: string | { craftedId: string };
  batchNo: string;
  qty: string;
  expiry: string;
  /** Post the expiry as plain text: an impossible date such as 31 February cannot sit in a date field. */
  expiryAsText?: boolean;
  refusal: RegExp;
};

/**
 * Fill the form as given, with the browser's own required/min checks switched
 * off, send it, and expect the server's refusal and no batch written.
 */
async function refused(page: Page, a: Attempt): Promise<void> {
  await openStock(page);
  await form(page).evaluate((f: HTMLFormElement) => {
    f.noValidate = true;
  });
  if (typeof a.drug === "string") {
    if (a.drug) await drugSelect(page).selectOption({ label: a.drug });
  } else {
    await drugSelect(page).evaluate((s: HTMLSelectElement, id: string) => {
      s.add(new Option("Crafted item", id));
      s.value = id;
    }, a.drug.craftedId);
  }
  await batchInput(page).fill(a.batchNo);
  await qtyInput(page).fill(a.qty);
  if (a.expiryAsText) {
    // A date field will not hold it (and React puts its type back on input),
    // so the date field sits this one out and a plain field posts the text.
    await expiryInput(page).evaluate((i: HTMLInputElement, value: string) => {
      i.disabled = true;
      const posted = document.createElement("input");
      posted.type = "hidden";
      posted.name = "expiryAt";
      posted.value = value;
      i.form?.appendChild(posted);
    }, a.expiry);
  } else if (a.expiry) {
    await expiryInput(page).fill(a.expiry);
  }

  await receive(page).click();
  await expect(page.getByRole("alert").filter({ hasText: a.refusal })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: a.refusal })).toContainText("Nothing was received.");
  await expect(page).toHaveURL(/\/pharmacy\/stock$/);
  await openStock(page);
  if (a.batchNo) await expect(ledgerRows(page, a.batchNo), `batch ${a.batchNo} was not written`).toHaveCount(0);
}

test("past the browser's checks, the server refuses a batch it cannot stand behind and writes nothing", async ({ page }) => {
  await signInAs(page, "pharmacy");
  const good = istDay(400);

  await test.step("no drug chosen", async () => {
    await refused(page, { drug: "", batchNo: `CTZ${RUN}A`, qty: "100", expiry: good, refusal: /Choose the drug this batch is of\./ });
  });
  await test.step("a drug that is not in the master", async () => {
    await refused(page, {
      drug: { craftedId: "987654321" },
      batchNo: `CTZ${RUN}B`,
      qty: "100",
      expiry: good,
      refusal: /That drug is not in the drug master\./,
    });
  });
  await test.step("a drug id past the database's integer range", async () => {
    await refused(page, {
      drug: { craftedId: "99999999999" },
      batchNo: `CTZ${RUN}H`,
      qty: "100",
      expiry: good,
      refusal: /That drug is not in the drug master\./,
    });
  });
  await test.step("no batch number", async () => {
    // With no batch number to look for, the drug's own block keeps its row count.
    await openStock(page);
    const before = await drugBlockRows(page).count();
    expect(before, "the drug's line in the ledger").toBeGreaterThan(0);
    await refused(page, { drug: OPTION, batchNo: "", qty: "100", expiry: good, refusal: /Enter the batch number printed on the pack\./ });
    await expect(drugBlockRows(page)).toHaveCount(before);
  });
  const quantity = /Enter the quantity received, a whole number from 1 to 2,147,483,647\./;
  await test.step("a quantity of 0", async () => {
    await refused(page, { drug: OPTION, batchNo: `CTZ${RUN}J`, qty: "0", expiry: good, refusal: quantity });
  });
  await test.step("a negative quantity", async () => {
    await refused(page, { drug: OPTION, batchNo: `CTZ${RUN}K`, qty: "-5", expiry: good, refusal: quantity });
  });
  await test.step("a quantity past the database's integer range", async () => {
    await refused(page, { drug: OPTION, batchNo: `CTZ${RUN}L`, qty: "2147483648", expiry: good, refusal: quantity });
  });
  await test.step("no expiry", async () => {
    await refused(page, { drug: OPTION, batchNo: `CTZ${RUN}C`, qty: "100", expiry: "", refusal: /Enter the expiry date printed on the pack\./ });
  });
  await test.step("an impossible date (31 February)", async () => {
    await refused(page, {
      drug: OPTION,
      batchNo: `CTZ${RUN}D`,
      qty: "100",
      expiry: "2027-02-31",
      expiryAsText: true,
      refusal: /The expiry date is not a valid date\./,
    });
  });
  await test.step("an expiry of today", async () => {
    await refused(page, { drug: OPTION, batchNo: `CTZ${RUN}E`, qty: "100", expiry: istDay(0), refusal: /This batch expires today\./ });
  });
  await test.step("an expiry of yesterday", async () => {
    await refused(page, { drug: OPTION, batchNo: `CTZ${RUN}F`, qty: "100", expiry: istDay(-1), refusal: /This batch has already expired\./ });
  });
  await test.step("an expiry a year ago", async () => {
    await refused(page, { drug: OPTION, batchNo: `CTZ${RUN}G`, qty: "100", expiry: istDay(-365), refusal: /This batch has already expired\./ });
  });
});

test("a real receipt lands once, under its drug, with the expiry that was entered", async ({ page }) => {
  await signInAs(page, "pharmacy");
  await openStock(page);
  const batchNo = `CTZ${RUN}R`;
  const expiry = istDay(400);

  // Every post of the form is counted and held, so a second click has time to land.
  const sent: string[] = [];
  await page.route(
    (url) => url.pathname === "/pharmacy/stock",
    async (route) => {
      const req = route.request();
      if (req.method() === "POST" && req.headers()["next-action"]) {
        sent.push(req.url());
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      await route.continue();
    }
  );

  await drugSelect(page).selectOption({ label: OPTION });
  await batchInput(page).fill(batchNo);
  await qtyInput(page).fill("240");
  await expiryInput(page).fill(expiry);
  await receive(page).dblclick();

  await expect(page.getByRole("status").filter({ hasText: "Stock batch received." })).toBeVisible();
  expect(sent, "one post for a double click").toHaveLength(1);

  await openStock(page);
  const row = ledgerRows(page, batchNo);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(`${batchNo} · exp ${shown(expiry)}`);
  await expect(row).toContainText("240 tablets on the shelf");
  // Listed under its own drug.
  const drugBlock = panel(page, /Drug Master & Batches/)
    .locator("tbody")
    .filter({ has: page.getByRole("row").filter({ hasText: new RegExp(`\\b${rx(batchNo)}\\b`) }) });
  await expect(drugBlock.getByRole("row").first()).toContainText(DRUG);

  // Nothing carries over into the next receipt.
  await expect(drugSelect(page)).toHaveValue("");
  await expect(expiryInput(page)).toHaveValue("");
});

/** The form's server action, as its no-JavaScript fallback names it. */
async function receiveActionField(page: Page): Promise<string> {
  await openStock(page);
  const name = await form(page).locator('input[type="hidden"][name^="$ACTION_ID_"]').getAttribute("name");
  expect(name, "the Receive Batch action's id in the form").toBeTruthy();
  return name as string;
}

/** Post the Receive Batch form by hand from `page`, as a browser without JavaScript would. */
async function craftedReceipt(page: Page, actionField: string, fields: Record<string, string>): Promise<void> {
  await page.evaluate(
    async ({ actionField, fields }) => {
      const body = new FormData();
      body.append(actionField, "");
      for (const [k, v] of Object.entries(fields)) body.append(k, v);
      await fetch("/pharmacy/stock", { method: "POST", body });
    },
    { actionField, fields }
  );
}

test("a crafted post is refused for a role that may not receive stock, and writes nothing", async ({ page, browser }) => {
  await signInAs(page, "pharmacy");
  const actionField = await receiveActionField(page);
  const drugId = await drugSelect(page).locator("option", { hasText: OPTION }).getAttribute("value");
  expect(drugId).toBeTruthy();

  await test.step("from the pharmacist, the crafted post reaches the server's expiry check", async () => {
    const batchNo = `CTZ${RUN}P`;
    await craftedReceipt(page, actionField, { drugId: drugId as string, batchNo, qty: "50", expiryAt: istDay(0) });
    // The refusal's toast lives five seconds: look for it as soon as the page is back.
    await page.goto("/pharmacy/stock");
    const toast = page.getByRole("alert").filter({ hasText: /This batch expires today\./ });
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Nothing was received.");
    await openStock(page);
    await expect(ledgerRows(page, batchNo)).toHaveCount(0);
  });

  await test.step("from a nurse, a valid batch is refused for the role", async () => {
    const batchNo = `CTZ${RUN}N`;
    const nurse = await (await browser.newContext()).newPage();
    await signInAs(nurse, "nurse");
    const landing = new URL(nurse.url()).pathname;
    await craftedReceipt(nurse, actionField, { drugId: drugId as string, batchNo, qty: "50", expiryAt: istDay(400) });
    await nurse.goto(landing);
    await expect(nurse.getByRole("alert").filter({ hasText: "Your role does not allow that action." })).toBeVisible();
    await nurse.context().close();

    await openStock(page);
    await expect(ledgerRows(page, batchNo)).toHaveCount(0);
  });
});
