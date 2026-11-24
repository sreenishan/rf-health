import { expect, test, type Locator, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import { canAccess, type Role } from "../src/lib/access";
import { inAppReturnPath } from "../src/lib/return-path";
import { RUN, signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * UI review Batch 1c, feedback and dead ends (presentation only):
 *
 *  UI-10  Errors and warnings stay until dismissed or until you leave the
 *         screen that raised them (owner decision, 20 Oct 2026). An error
 *         toast is on a tinted ground, takes the pointer, and outlives a later
 *         success on the same screen; leaving the screen removes it (and the
 *         page's room for it). A success toast still leaves by itself, read
 *         out through the always-mounted status region. While one stays, the
 *         page makes room for the stack at its end, an open dialog sits above
 *         it, and dismissing it from the keyboard (Dismiss or Escape) returns
 *         focus to the page.
 *  UI-11  A role is never offered a button to a screen it cannot open: the
 *         insurance desk gets the printed final bill instead of Billing, the
 *         pharmacy no Open Bill, and every link on their screens opens.
 *  UI-12  A raised bill's own screen (where it is voided) opens from the Bill
 *         History and the record's Documents (its rows aligned); a print goes
 *         back to the screen that opened it (never to a `?from=` on its
 *         address, never to a screen the signed-in role cannot open, and
 *         forgotten on sign-out), and its tab title names the document and
 *         number.
 *  UI-14  No reason or choice is chosen for the user: a calendar event's cancel
 *         reason (patient appointments' cancel and reschedule reasons were
 *         retired with them in Step 2), the indent's ward and drug, a new login's role, a new
 *         payer's type and figures, a new service's and a charge's category
 *         all start empty.
 *
 * WRITES DATA: one patient registered; refused saves (duplicate specialty
 * names, which write nothing); General Medicine saved unchanged (the same
 * values written back, no change recorded).
 */

test.describe.configure({ mode: "serial" });

/** In-app links on the page, as paths (no query), printed documents included (a bill prints for some roles only, D-10). */
async function screenLinks(page: Page): Promise<string[]> {
  const hrefs = await page.locator("a[href^='/']").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  return [...new Set(hrefs.map((h) => h.split(/[?#]/)[0]))].filter((h) => h !== "/");
}

async function expectEveryLinkOpens(page: Page, role: Role) {
  const refused = (await screenLinks(page)).filter((h) => !canAccess(role, h));
  expect(refused, `links on ${new URL(page.url()).pathname} the ${role} role cannot open`).toEqual([]);
}

/* ── UI-10 ─────────────────────────────────────────────────────────────── */

test("UI-10: an error toast stays until dismissed; a success toast leaves by itself", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/masters/specialties");
  // The polite live region is there before any toast, so one inserted later is read out.
  const region = page.locator('[data-toast-region][role="status"]');
  await expect(region).toHaveCount(1);
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Add Specialty" }) });
  await form.locator('input[name="name"]').fill("General Medicine");
  await form.getByRole("button", { name: "Add Specialty" }).click();
  const error = page.getByRole("alert").filter({ hasText: /already exists/ });
  await expect(error).toBeVisible();
  await expect(error).toHaveAttribute("data-toast", "error");
  await expect(error).toHaveClass(/bg-critical-soft/);
  // Not nested in the polite region: an error is its own alert.
  await expect(region.locator('[data-toast="error"]')).toHaveCount(0);
  // It takes the pointer (a click on it never presses what lies beneath), and
  // a click anywhere on it but its Dismiss button leaves it where it is.
  expect(await error.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("auto");
  const box = (await error.boundingBox())!;
  const hit = await page.evaluate(
    ([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-toast="error"]'),
    [box.x + box.width / 2, box.y + box.height / 2]
  );
  expect(hit, "the toast, not the page beneath, is under its centre").toBe(true);
  await error.locator("p").click();
  await expect(error).toBeVisible();
  // The same refusal again replaces it rather than stacking.
  await form.locator('input[name="name"]').fill("General Medicine");
  await form.getByRole("button", { name: "Add Specialty" }).click();
  await page.waitForLoadState("networkidle");
  await expect(error).toHaveCount(1);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(7_000);
  await expect(error, "still there after seven seconds").toBeVisible();

  // A success after it (General Medicine saved unchanged, which records no
  // change) does not take the error away; the success leaves by itself.
  await page.getByRole("link", { name: "Edit General Medicine" }).click();
  await page.waitForURL(/\/masters\/specialties\?edit=\d+(?:#edit-form)?$/);
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.mouse.move(5, 5);
  const saved = region.locator('[data-toast="success"]').filter({ hasText: "Specialty saved." });
  await expect(saved).toBeVisible();
  await expect(saved, "a polite toast carries no role of its own").not.toHaveAttribute("role", /.*/);
  await expect(error, "the error outlives a later success").toBeVisible();
  await expect(saved, "gone by itself").toHaveCount(0, { timeout: 9_000 });
  await expect(error, "and is still there after it").toBeVisible();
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
  // Required, and unique across patients: a fresh number per registration.
  const aadhaar = testAadhaar();
  await reg.locator('input[name="aadhaar"]').fill(aadhaar);
  await reg.getByRole("checkbox", { name: /I confirm that the patient has provided consent/ }).check();
  await page.getByRole("button", { name: "Register Patient" }).click();
  await page.mouse.move(5, 5);
  await page.waitForURL(/\/patients\/(\d+$|new\?duplicate=\d+)/);
  if (page.url().includes("duplicate=")) {
    // The warning brings the form back without the Aadhaar number: type it again.
    await reg.locator('input[name="aadhaar"]').fill(aadhaar);
    await page.getByRole("button", { name: "Register as a new patient" }).click();
    await page.mouse.move(5, 5);
    await page.waitForURL(/\/patients\/\d+$/);
  }
  const success = page
    .locator('[data-toast-region][role="status"] [data-toast="success"]')
    .filter({ hasText: "Patient registered successfully." });
  await expect(success).toBeVisible();
  await expect(success, "gone by itself").toHaveCount(0, { timeout: 9_000 });
});

/** True when the point at the centre of the element belongs to it (nothing drawn over it). */
async function onTop(el: Locator): Promise<boolean> {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === node || node.contains(hit));
  });
}

test("UI-10: a toast that stays never hides a control: the page makes room, a dialog sits above it, focus returns to the page", async ({
  page,
}) => {
  await signInAs(page, "admin");
  // A patient for the quick view below.
  await page.goto("/patients");
  const patientId = Number(
    (await page.locator('a[href^="/patients/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "")))
      .map((h) => h.match(/^\/patients\/(\d+)$/)?.[1])
      .find(Boolean) ?? 0
  );
  expect(patientId, "a patient on the list").toBeGreaterThan(0);
  await page.goto("/masters/specialties");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Add Specialty" }) });
  const refuse = async () => {
    await form.locator('input[name="name"]').fill("General Medicine");
    await form.getByRole("button", { name: "Add Specialty" }).click();
    await page.mouse.move(5, 5);
  };
  const error = page.getByRole("alert").filter({ hasText: /already exists/ });
  const stack = page.locator("[data-toast-stack]");
  const clearance = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--toast-stack-clear"));
  await refuse();
  await expect(error).toBeVisible();

  // The page gains room at its end for the stack: scrolled to the end, the
  // last control on the screen sits above the stack, and a control that takes
  // focus is scrolled clear of it.
  await expect.poll(async () => parseFloat(await clearance()), { message: "room kept for the stack" }).toBeGreaterThan(24);
  const controls = page.locator("#main-content :is(a[href], button, input:not([type=hidden]), select, textarea):visible");
  const last = controls.last();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const lastBox = (await last.boundingBox())!;
  const stackTop = (await stack.boundingBox())!.y;
  expect(lastBox.y + lastBox.height, "scrolled to the end, the last control is above the stack").toBeLessThanOrEqual(stackTop);
  await page.evaluate(() => window.scrollTo(0, 0));
  await last.focus();
  expect(await onTop(last), "a focused control is scrolled clear of the stack").toBe(true);

  // Dismissed from the keyboard (Escape inside it), focus goes back to the
  // page, not to <body>, and the room is given back.
  await error.getByRole("button", { name: "Dismiss notification" }).focus();
  await page.keyboard.press("Escape");
  await expect(error).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("main-content");
  expect(await clearance()).toBe("");

  // Again, with the patient quick view opened over it on the same screen
  // (through the event its Quick view buttons send: no screen offering those
  // buttons raises a toast that stays, and leaving this one removes the
  // toast). While the quick view is open, the stack sits beneath it and Open
  // full record is not covered; closed, the toast is on top again.
  await refuse();
  await expect(error).toBeVisible();
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("hms:patient-quick-view", { detail: id })), patientId);
  const open = page.getByRole("dialog", { name: "Patient quick view" }).getByRole("link", { name: "Open full record" });
  await expect(open).toBeVisible();
  await expect(stack).toHaveCSS("z-index", "40");
  expect(await onTop(open), "the toast does not cover Open full record").toBe(true);
  await page.keyboard.press("Escape");
  await expect(open).toHaveCount(0);
  await expect(stack).toHaveCSS("z-index", "60");
  await expect(error).toBeVisible();

  // Dismiss pressed with focus on it: focus goes back to the page.
  await error.getByRole("button", { name: "Dismiss notification" }).focus();
  await page.keyboard.press("Enter");
  await expect(error).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("main-content");
});

test("UI-10: errors stay until dismissed or until you leave the screen that raised them", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/masters/specialties");
  const labels = await page
    .locator('a[aria-label^="Edit "][href^="/masters/specialties?edit="]')
    .evaluateAll((as) => as.map((a) => (a.getAttribute("aria-label") ?? "").replace(/^Edit /, "")));
  const other = labels.find((n) => n !== "General Medicine");
  expect(labels, "General Medicine on the list").toContain("General Medicine");
  expect(other, "a second specialty on the list").toBeTruthy();

  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Add Specialty" }) });
  const refuse = async (name: string) => {
    await form.locator('input[name="name"]').fill(name);
    await form.getByRole("button", { name: "Add Specialty" }).click();
    await page.mouse.move(5, 5);
  };
  const errors = page.locator('[data-toast-stack] [role="alert"][data-toast="error"]');
  const first = errors.filter({ hasText: 'A specialty named "General Medicine" already exists.' });
  const second = errors.filter({ hasText: `A specialty named "${other}" already exists.` });
  const clearance = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--toast-stack-clear"));

  // Two distinct refusals on this screen: both stay.
  await refuse("General Medicine");
  await expect(first).toBeVisible();
  await refuse(other!);
  await expect(second).toBeVisible();
  await expect(errors).toHaveCount(2);
  await expect.poll(async () => parseFloat(await clearance()), { message: "room kept for the stack" }).toBeGreaterThan(24);

  // Still on this screen (a new query string, then a success): both stay.
  await page.getByRole("link", { name: "Edit General Medicine" }).click();
  await page.waitForURL(/\/masters\/specialties\?edit=\d+(?:#edit-form)?$/);
  await expect(errors).toHaveCount(2);
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.mouse.move(5, 5);
  await expect(page.locator('[data-toast-region] [data-toast="success"]').filter({ hasText: "Specialty saved." })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/masters/specialties");
  await page.waitForTimeout(1_000);
  await expect(first, "the first error outlives a success on the same screen").toBeVisible();
  await expect(second, "and so does the second").toBeVisible();

  // Leaving the screen (Patients in the sidebar): no error toast remains, and
  // the page's room for the stack is given back.
  await page.locator('[data-app-sidebar] a[href="/patients"]').first().click();
  await page.waitForURL(/\/patients$/);
  await pageShown(page);
  await expect(page.locator('[data-toast-stack] [data-toast="error"]'), "no error toast on the next screen").toHaveCount(0);
  await expect.poll(clearance, { message: "--toast-stack-clear removed" }).toBe("");

  // Back on a screen, a new error appears as before (and the old ones do not come back).
  await page.goBack();
  await page.waitForURL((url) => url.pathname === "/masters/specialties");
  await pageShown(page);
  await page.waitForTimeout(500);
  await expect(errors, "the errors left behind do not come back").toHaveCount(0);
  await refuse(other!);
  await expect(second).toBeVisible();
  await expect(errors).toHaveCount(1);
  await expect.poll(async () => parseFloat(await clearance()), { message: "room kept again" }).toBeGreaterThan(24);
  await page.waitForTimeout(6_000);
  await expect(second, "and it stays").toBeVisible();
  await second.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(errors).toHaveCount(0);
  await expect.poll(clearance).toBe("");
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

test("UI-12: a print's way back is only ever an in-app screen", () => {
  const kept: [string, string][] = [
    ["/billing/history", "/billing/history"],
    ["/patients/12?tab=documents", "/patients/12?tab=documents"],
    ["/lab/reports#r-4", "/lab/reports#r-4"],
    ["/billing/./history", "/billing/history"],
    ["/patients?q=Ravi%20Teja", "/patients?q=Ravi%20Teja"],
  ];
  for (const [given, back] of kept) expect(inAppReturnPath(given), given).toBe(back);
  const refused: unknown[] = [
    null,
    undefined,
    42,
    "",
    "billing/history",
    "//evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "/\u0000x",
    "/\u007f",
    "/\u0085/evil.example",
    "/ /evil.example",
    "/\\evil.example",
    "\\/evil.example",
    // Escaped, the same characters are refused too.
    "/%09/evil.example",
    "/%0A/evil.example",
    "/%5Cevil.example",
    "/%2F%2Fevil.example",
    "/%2Fevil.example",
    "/%E0%A4%A",
    "https://evil.example/",
    "javascript:alert(1)",
    "/print/bill/7",
    "/PRINT/bill/7",
    "/%70rint/bill/7",
    "/login",
    "/login?error=invalid",
    "/api/health",
    `/${"a".repeat(512)}`,
  ];
  for (const given of refused) expect(inAppReturnPath(given), JSON.stringify(given)).toBeNull();
});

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

  // A `?from=` on a print's address is never read: a tab or line break that
  // browsers drop ("/<tab>/evil.example" would resolve as "//evil.example")
  // leaves the back link on the screen this tab noted.
  for (const from of ["/%09/evil.example", "/%0A/evil.example"]) {
    await page.goto(`/print/bill/${encounterId}?from=${from}`);
    await expect(back).toHaveAttribute("data-print-back", "/billing/history");
    await expect(back).toHaveAttribute("href", "/billing/history");
    expect(new URL((await back.getAttribute("href"))!, page.url()).origin).toBe(new URL(page.url()).origin);
  }
  // A tab that noted no screen (a link opened fresh) goes back to "/".
  const fresh = await page.context().newPage();
  await fresh.goto(`/print/bill/${encounterId}?from=/%09/evil.example`);
  await fresh.waitForLoadState("networkidle");
  await fresh.waitForTimeout(500);
  await expect(fresh.getByRole("link", { name: /Back to hospital system/ })).toHaveAttribute("data-print-back", "/");
  await fresh.close();
  await page.goto("/billing/history");

  // The bill number opens the bill's own screen: the billed state, with Void (or why not).
  await page.locator(`a[href="/billing/${encounterId}"]`).first().click();
  await page.waitForURL(new RegExp(`/billing/${encounterId}$`));
  await expect(page.getByRole("heading", { name: "Void This Bill" })).toBeVisible();

  // The record's Documents: the bill with its number and time, and Open Bill for billing.
  await page.goto(`${patientHref}?tab=documents`);
  const doc = page.locator(`[data-document="bill-${encounterId}"]`);
  await expect(doc.locator("[data-document-number]")).toHaveText(billNo);
  await expect(doc).toContainText(/\d{1,2}:\d{2}\s?(am|pm)/i);
  await expect(doc.getByRole("link", { name: /^Open Bill/ })).toHaveAttribute("href", `/billing/${encounterId}`);

  // A role that cannot open billing but prints bills (the insurance desk, D-10) sees the print only.
  await signInAs(page, "insurance");
  await page.goto(`${patientHref}?tab=documents`);
  await expect(page.locator(`[data-document="bill-${encounterId}"]`)).toHaveCount(1);
  await expect(page.locator(`[data-document="bill-${encounterId}"]`).getByRole("link", { name: /^Open Bill/ })).toHaveCount(0);
  await expect(page.locator("[data-open-bill-spacer]"), "no space kept for a button this role never gets").toHaveCount(0);
  await expectEveryLinkOpens(page, "insurance");

  // This tab still notes the Bill History, noted for billing; the insurance
  // desk cannot open it, so the print's way back is "/", never No access.
  expect(await page.evaluate(() => sessionStorage.getItem("rf:print-return"))).toBe("/billing/history");
  await page.goto(`/print/bill/${encounterId}`);
  await expect(back).toHaveAttribute("data-print-back", "/");
  await expect(back).toHaveAttribute("href", "/");

  // Signing out forgets the noted screen.
  await page.goto(`${patientHref}?tab=documents`);
  await page.locator('[data-app-header] button[aria-haspopup="listbox"]').click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/login/);
  expect(await page.evaluate(() => sessionStorage.getItem("rf:print-return"))).toBeNull();

  // Rows without Open Bill keep its width, so every row's date and Print line up. Read as the
  // administrator, who is shown Open Bill and every document: the billing desk is now shown the
  // bills only (need-to-know stage 2, owner 13 Nov 2026), often a single row.
  // The bill above may be the only document of a patient an earlier spec registered, so the record read is
  // the first billed patient in the Bill History with the bill and at least one other document.
  await signInAs(page, "admin");
  await page.goto("/billing/history");
  const billed = await page
    .locator("tbody tr")
    .filter({ has: page.locator('a[href^="/print/bill/"]') })
    .evaluateAll((rows) =>
      rows.map((r) => ({
        patient: r.querySelector('a[href^="/patients/"]')?.getAttribute("href") ?? "",
        bill: (r.querySelector('a[href^="/print/bill/"]')?.getAttribute("href") ?? "").replace(/^\/print\/bill\//, ""),
      }))
    );
  let printEdges: (number | null)[] = [];
  for (const b of [{ patient: patientHref, bill: encounterId }, ...billed].filter((b) => b.patient && b.bill).slice(0, 15)) {
    await page.goto(`${b.patient}?tab=documents`);
    await pageShown(page);
    if ((await page.locator("[data-document]").count()) < 2) continue;
    await expect(page.locator(`[data-document="bill-${b.bill}"]`).getByRole("link", { name: /^Open Bill/ })).toHaveCount(1);
    printEdges = await page
      .locator("[data-document]")
      .evaluateAll((rows) =>
        rows.map((r) => {
          const print = [...r.querySelectorAll("span")].find((s) => s.textContent?.trim() === "Print");
          return print ? Math.round(print.getBoundingClientRect().right) : null;
        })
      );
    break;
  }
  expect(printEdges.length, "the bill and at least one other document").toBeGreaterThan(1);
  expect(new Set(printEdges).size, `Print at one edge on every row (${printEdges.join(", ")})`).toBe(1);
});

/* ── UI-14 ─────────────────────────────────────────────────────────────── */

// Patient appointments (and their cancel and reschedule forms) were retired in hospital feedback Step 2
// (17 Nov 2026); the Calendar's Cancel Event, the cancel with a reason that replaced them, is held to the same rule.
test("UI-14: a calendar event's cancel starts with no reason written; Cancel Event reads as final", async ({ page }) => {
  await signInAs(page, "doctor");
  let href = "";
  for (const url of ["/calendar", "/calendar?view=week"]) {
    await page.goto(url);
    await pageShown(page);
    // The doctor's own calendar: an event still standing (a cancelled one shows its Cancelled badge).
    for (const row of await page.locator("li[data-calendar-event]").all()) {
      if ((await row.getByText("Cancelled", { exact: true }).count()) > 0) continue;
      href = (await row.locator('a[href^="/calendar/"]').first().getAttribute("href")) ?? "";
      if (href) break;
    }
    if (href) break;
  }
  expect(href, "an event on the doctor's own calendar").toMatch(/^\/calendar\/\d+$/);
  await page.goto(href);
  await pageShown(page);
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Cancel Event" }) });
  await expect(form.locator('textarea[name="cancelReason"]')).toHaveValue("");
  const button = form.getByRole("button", { name: "Cancel Event" });
  // An outline danger button: red text and edge on white, not a solid red block.
  expect(await button.evaluate((el) => [el.classList.contains("bg-critical"), el.classList.contains("text-critical")])).toEqual([
    false,
    true,
  ]);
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
