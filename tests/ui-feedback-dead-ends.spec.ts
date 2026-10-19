import { expect, test, type Page } from "@playwright/test";
import { canAccess, type Role } from "../src/lib/access";
import { RUN, signInAs } from "./support/journey";

/**
 * UI review Batch 1c, feedback and dead ends (presentation only):
 *
 *  UI-10  An error toast stays until it is dismissed (on a tinted ground); a
 *         success toast still leaves by itself.
 *  UI-11  A role is never offered a button to a screen it cannot open: the
 *         insurance desk gets the printed final bill instead of Billing, the
 *         pharmacy no Open Bill, and every link on their screens opens.
 *  UI-12  A raised bill's own screen (where it is voided) opens from the Bill
 *         History and the record's Documents; a print goes back to the screen
 *         that opened it, and its tab title names the document and number.
 *  UI-14  No reason or choice is chosen for the user: cancel and reschedule
 *         reasons, the indent's ward and drug, a new login's role, a new
 *         payer's type and figures, a new service's and a charge's category
 *         all start empty.
 *
 * WRITES DATA: one patient registered; one refused save (a duplicate
 * specialty name, which writes nothing).
 */

test.describe.configure({ mode: "serial" });

/** In-app links on the page, as paths (no query), prints left out (any signed-in login prints). */
async function screenLinks(page: Page): Promise<string[]> {
  const hrefs = await page.locator("a[href^='/']").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  return [...new Set(hrefs.map((h) => h.split(/[?#]/)[0]))].filter((h) => !h.startsWith("/print/") && h !== "/");
}

async function expectEveryLinkOpens(page: Page, role: Role) {
  const refused = (await screenLinks(page)).filter((h) => !canAccess(role, h));
  expect(refused, `links on ${new URL(page.url()).pathname} the ${role} role cannot open`).toEqual([]);
}

/* ── UI-10 ─────────────────────────────────────────────────────────────── */

test("UI-10: an error toast stays until dismissed; a success toast leaves by itself", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/masters/specialties");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Add Specialty" }) });
  await form.locator('input[name="name"]').fill("General Medicine");
  await form.getByRole("button", { name: "Add Specialty" }).click();
  const error = page.getByRole("alert").filter({ hasText: /already exists/ });
  await expect(error).toBeVisible();
  await expect(error).toHaveAttribute("data-toast", "error");
  await expect(error).toHaveClass(/bg-critical-soft/);
  // It never blocks the form beneath it: clicks pass through, and the same
  // refusal again replaces it rather than stacking.
  expect(await error.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  await form.locator('input[name="name"]').fill("General Medicine");
  await form.getByRole("button", { name: "Add Specialty" }).click();
  await page.waitForLoadState("networkidle");
  await expect(error).toHaveCount(1);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(7_000);
  await expect(error, "still there after seven seconds").toBeVisible();
  await error.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(error).toHaveCount(0);

  // A success: registering a patient. The pointer is moved off the toast
  // (hovering pauses it).
  await signInAs(page, "front_desk");
  await page.goto("/patients/new");
  const reg = page.locator('form:has(input[name="consent"])');
  await reg.locator('input[name="name"]').fill(`Meenakshi Sundaram ${RUN}`);
  await reg.locator('input[name="age"]').fill("61");
  await reg.locator('select[name="sex"]').selectOption({ label: "Female" });
  await reg.locator('input[name="phone"]').fill(`85${RUN}`);
  await reg.locator('textarea[name="address"]').fill("No. 3, Pillaiyar Koil Street, Mylapore, Chennai 600004");
  await reg.getByRole("checkbox", { name: /I confirm that the patient has provided consent/ }).check();
  await page.getByRole("button", { name: "Register Patient" }).click();
  await page.mouse.move(5, 5);
  await page.waitForURL(/\/patients\/(\d+$|new\?duplicate=\d+)/);
  if (page.url().includes("duplicate=")) {
    await page.getByRole("button", { name: "Register as a new patient" }).click();
    await page.mouse.move(5, 5);
    await page.waitForURL(/\/patients\/\d+$/);
  }
  const success = page.getByRole("status").filter({ hasText: "Patient registered successfully." });
  await expect(success).toBeVisible();
  await expect(success).toHaveAttribute("data-toast", "success");
  await expect(success, "gone by itself").toHaveCount(0, { timeout: 9_000 });
});

/* ── UI-11 ─────────────────────────────────────────────────────────────── */

test("UI-11: the insurance desk gets the final bill print, never a link to Billing", async ({ page }) => {
  await signInAs(page, "insurance");
  await page.goto("/insurance/claims");
  await expectEveryLinkOpens(page, "insurance");
  const claim = await page.locator('a[href^="/insurance/claims/"]').first().getAttribute("href");
  const id = claim?.match(/\/insurance\/claims\/(\d+)$/)?.[1] ?? "";
  expect(id, "a billed, insured visit with a claim").not.toBe("");
  await page.goto(`/insurance/${id}`);
  await expect(page.getByRole("link", { name: "Open Final Bill" })).toHaveAttribute("href", `/print/bill/${id}`);
  await expect(page.locator('a[href^="/billing/"]')).toHaveCount(0);
  await expectEveryLinkOpens(page, "insurance");

  // Before the bill: no final bill to open, and still no Billing link.
  await page.goto("/insurance");
  await expectEveryLinkOpens(page, "insurance");
  const preauth = (await page.locator('a[href^="/insurance/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).find((h) =>
    /^\/insurance\/\d+$/.test(h)
  );
  if (preauth) {
    await page.goto(preauth);
    await expect(page.locator('a[href^="/billing/"]')).toHaveCount(0);
    await expectEveryLinkOpens(page, "insurance");
  }
});

test("UI-11: the pharmacy's dispensing sheet offers no Open Bill, and every link on it opens", async ({ page }) => {
  await signInAs(page, "pharmacy");
  await page.goto("/pharmacy");
  await expectEveryLinkOpens(page, "pharmacy");
  const sheet = (await page.locator('a[href^="/pharmacy/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).find((h) =>
    /^\/pharmacy\/\d+$/.test(h)
  );
  expect(sheet, "a dispensing sheet").toBeTruthy();
  await page.goto(sheet!);
  await expect(page.getByRole("link", { name: "Open Bill" })).toHaveCount(0);
  await expectEveryLinkOpens(page, "pharmacy");
});

/* ── UI-12 ─────────────────────────────────────────────────────────────── */

test("UI-12: a raised bill's screen opens from Bill History and the record; prints go back where they came from", async ({ page }) => {
  await signInAs(page, "billing");
  await page.goto("/billing/history");
  const row = page.locator("tbody tr").filter({ has: page.locator('a[href^="/print/bill/"]') }).first();
  const billLink = row.locator('a[href^="/billing/"]').first();
  const billNo = (await billLink.innerText()).trim();
  expect(billNo).toMatch(/^RFH\/B\/\d{4}\/\d{5}(-R\d+)?$/);
  const encounterId = ((await billLink.getAttribute("href")) ?? "").match(/^\/billing\/(\d+)$/)?.[1] ?? "";
  expect(encounterId).not.toBe("");
  const patientHref = (await row.locator('a[href^="/patients/"]').first().getAttribute("href")) ?? "";

  // The print: titled with its number, and back to the Bill History.
  await row.getByRole("link", { name: `Print bill ${billNo}` }).click();
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  await expect(page).toHaveTitle(`Final Bill ${billNo} | RF Health`);
  const back = page.getByRole("link", { name: /Back to hospital system/ });
  await expect(back).toHaveAttribute("href", "/billing/history");
  await back.click();
  await page.waitForURL(/\/billing\/history$/);

  // The bill number opens the bill's own screen: the billed state, with Void (or why not).
  await page.locator(`a[href="/billing/${encounterId}"]`).first().click();
  await page.waitForURL(new RegExp(`/billing/${encounterId}$`));
  await expect(page.getByRole("heading", { name: "Void This Bill" })).toBeVisible();

  // The record's Documents: the bill with its number and time, and Open bill for billing.
  await page.goto(`${patientHref}?tab=documents`);
  const doc = page.locator(`[data-document="bill-${encounterId}"]`);
  await expect(doc.locator("[data-document-number]")).toHaveText(billNo);
  await expect(doc).toContainText(/\d{1,2}:\d{2}\s?(am|pm)/i);
  await expect(doc.getByRole("link", { name: /^Open bill/ })).toHaveAttribute("href", `/billing/${encounterId}`);

  // A role that cannot open billing sees the print only.
  await signInAs(page, "doctor");
  await page.goto(`${patientHref}?tab=documents`);
  await expect(page.locator(`[data-document="bill-${encounterId}"]`).getByRole("link", { name: /^Open bill/ })).toHaveCount(0);
  await expectEveryLinkOpens(page, "doctor");
});

/* ── UI-14 ─────────────────────────────────────────────────────────────── */

test("UI-14: cancel and reschedule start with no reason chosen; Cancel reads as final", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto("/appointments?view=list");
  const hrefs = [
    ...new Set(
      (await page.locator('a[href^="/appointments/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).filter((h) =>
        /^\/appointments\/\d+$/.test(h)
      )
    ),
  ];
  let found = false;
  for (const h of hrefs.slice(0, 20)) {
    await page.goto(h);
    if ((await page.getByRole("button", { name: "Cancel Appointment" }).count()) === 0) continue;
    found = true;
    const cancel = page.locator('select[name="cancelReason"]');
    await expect(cancel).toHaveValue("");
    await expect(cancel.locator("option").first()).toHaveText("Choose a reason…");
    await expect(cancel.locator("option").first()).toHaveJSProperty("disabled", true);
    const button = page.getByRole("button", { name: "Cancel Appointment" });
    // An outline danger button: red text and edge on white, not a solid red block.
    expect(await button.evaluate((el) => [el.classList.contains("bg-critical"), el.classList.contains("text-critical")])).toEqual([
      false,
      true,
    ]);
    await expect(page.getByText("Final: the slot is released.").first()).toBeVisible();
    const reschedule = page.locator("form").filter({ has: page.getByRole("button", { name: "Move Appointment" }) });
    if ((await reschedule.count()) > 0) await expect(reschedule.locator('select[name="reason"]')).toHaveValue("");
    break;
  }
  expect(found, "an appointment still awaiting arrival").toBe(true);
});

test("UI-14: indents, new logins, payers, services and charges start with nothing chosen", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/pharmacy/indents");
  const indent = page.locator('form:has(input[name="qtyRequested"])');
  await expect(indent.locator('select[name="wardId"]')).toHaveValue("");
  await expect(indent.locator('select[name="drugId"]')).toHaveValue("");
  await expect(indent.locator('input[name="qtyRequested"]')).not.toHaveAttribute("placeholder", /\d/);

  await signInAs(page, "admin");
  await page.goto("/masters/users");
  await expect(page.locator("form").filter({ has: page.getByRole("button", { name: "Add User" }) }).locator('select[name="role"]')).toHaveValue("");
  await page.goto("/masters/payers");
  const payer = page.locator("form").filter({ has: page.getByRole("button", { name: "Add Payer" }) });
  await expect(payer.locator('select[name="type"]')).toHaveValue("");
  await expect(payer.locator('input[name="copayPercent"]')).toHaveValue("");
  await expect(payer.locator('input[name="coveredRoomRate"]')).toHaveValue("");
  await page.goto("/masters/services");
  await expect(page.locator("form").filter({ has: page.getByRole("button", { name: "Add Service" }) }).locator('select[name="category"]')).toHaveValue("");

  await signInAs(page, "billing");
  await page.goto("/billing");
  const bills = [
    ...new Set(
      (await page.locator('a[href^="/billing/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).filter((h) =>
        /^\/billing\/\d+$/.test(h)
      )
    ),
  ];
  for (const h of bills.slice(0, 10)) {
    await page.goto(h);
    const form = page.locator("[data-add-charge]");
    if ((await form.count()) === 0) continue;
    await expect(form.locator('select[name="category"]')).toHaveValue("");
    return;
  }
  throw new Error("no unbilled visit with the Add Charge form");
});
