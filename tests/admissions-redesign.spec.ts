import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { ENCOUNTER_STATUS } from "../src/lib/constants";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs } from "./support/journey";
import { fillRemainingRequired, pageShown, panel } from "./support/ui";

/**
 * Wave 4 (inpatient flow), track 2: Admission Requests (/admissions) and
 * Admit Patient (/admissions/[encounterId]/admit) on the shared design system,
 * plus the owner-approved item that lives on those screens.
 *
 *  UI-B2-PREFILL  The admit form no longer arrives with "Planned" chosen as
 *                 the Admission Type: the select opens on a disabled "Choose a
 *                 type…" (the bed page's reason prompt reads "Choose a reason…")
 *                 and stays required (docs/CONVENTIONS.md, Choices start
 *                 empty), so Confirm Admission sends nothing until a type is
 *                 chosen. Reserve Selected Bed stays formNoValidate, so a bed
 *                 can still be held before the type is known.
 *  Presentation   No page breadcrumb on Admit Patient (the header's is the one
 *                 Breadcrumb navigation; Back to Requests is its header
 *                 action); the worklist's figures are the shared figure card
 *                 (no beds Figure strip) and each request one identity cell
 *                 (PatientCell, UI-06); the picker keeps its hooks (the bedId
 *                 radio inside each tile's label, one section per ward,
 *                 [data-interactive]) and the form its button order; what the
 *                 admission knows is a rail list.
 *
 * The rules over the source run without a browser; the rest are page views
 * as the front desk. MAY WRITE DATA: when no request with an admit form is
 * waiting, one is made as the journey makes it (a walk-in signed off by the
 * doctor with admission advised), and when no bed can be chosen one bed in
 * Cleaning is turned round (Mark Clean & Ready), as housekeeping does. Nobody
 * is admitted and no bed is reserved: Confirm Admission is pressed only with
 * no type chosen, which the browser refuses.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const LIST_PAGE = "src/app/(app)/admissions/page.tsx";
const ADMIT_PAGE = "src/app/(app)/admissions/[encounterId]/admit/page.tsx";

/** The admission types, in the order the select offers them. */
const ADMISSION_TYPES = ["Emergency", "Planned", "Referral", "Day Care"];

/** The worklist's summary figures, in their order on the card. */
const SUMMARY_LABELS = ["Awaiting Bed", "Longest Wait", "Beds Vacant", "Occupancy"];

const BEDS_OCCUPIED = /^\d+ of \d+ beds occupied$/;

/** The admit form: the one form carrying the admission type. */
const admitForm = (page: Page): Locator =>
  page.locator("form").filter({ has: page.locator('select[name="admissionType"]') });

/** The beds this request can be admitted into (each tile is a label wrapping its radio). */
const freeTiles = (form: Locator): Locator => form.locator('label:has(input[name="bedId"])');

/** Links to `href` inside the page's own content that come before its h1: a page breadcrumb. */
async function linksBeforeTitle(page: Page, href: string): Promise<number> {
  return page.evaluate((target) => {
    const main = document.querySelector("#main-content");
    const h1 = main?.querySelector("h1");
    if (!main || !h1) return -1;
    return [...main.querySelectorAll(`a[href="${target}"]`)].filter(
      (a) => (a.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    ).length;
  }, href);
}

/**
 * As the front desk, an admit page that renders its form: the first waiting
 * request whose patient holds no other bed, or, when there is none, a new one
 * (a General Medicine walk-in signed off with admission advised). Returns its path.
 */
async function openAdmitForm(page: Page): Promise<string> {
  await signInAs(page, "front_desk");
  await page.goto("/admissions");
  await pageShown(page);
  const hrefs = await page
    .locator('a[href$="/admit"]')
    .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  for (const href of hrefs.filter((h) => /^\/admissions\/\d+\/admit$/.test(h)).slice(0, 10)) {
    await page.goto(href);
    await pageShown(page);
    if ((await admitForm(page).count()) === 1) return href;
  }

  const patient = await registerPatient(page, {
    name: "Kalaivani Sundaram",
    age: "58",
    sex: "Female",
    phone: `71${RUN}`,
    address: "No. 9, Bharathi Street, Mylapore, Chennai 600004",
  });
  await bookWalkIn(page, patient.id, "General Medicine");
  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, "General Medicine");
  await fillRemainingRequired(noteForm(page), "Admit for observation and intravenous fluids.");
  await page.getByRole("button", { name: "Sign & Advise Admission" }).click();
  await page.waitForURL(/\/doctor$/);
  await signInAs(page, "front_desk");
  const href = `/admissions/${encounterId}/admit`;
  await page.goto(href);
  await pageShown(page);
  await expect(admitForm(page), "the new request's admit form").toHaveCount(1);
  return href;
}

/** At least one bed this request can take on its admit page, turning round a bed in Cleaning if none. */
async function ensureFreeTile(page: Page, href: string): Promise<void> {
  for (let i = 0; i < 10; i++) {
    if ((await freeTiles(admitForm(page)).count()) > 0) return;
    await page.goto("/beds");
    await pageShown(page);
    const cleaning = page.locator('a[href^="/beds/"][title*=" · Cleaning"]').first();
    expect(await cleaning.count(), "a vacant bed, or one in Cleaning to turn round").toBeGreaterThan(0);
    await page.goto((await cleaning.getAttribute("href")) ?? "");
    await pageShown(page);
    await page.getByRole("button", { name: /Mark Clean/ }).click();
    await expect(page.getByText("Bed cleaned and ready for the next admission.").first()).toBeVisible();
    await page.goto(href);
    await pageShown(page);
  }
  throw new Error("No bed this request can take");
}

/* ── UI-B2-PREFILL ───────────────────────────────────────────────────────── */

test.describe("UI-B2-PREFILL: the admission type starts empty", () => {
  test("the source chooses no type in advance: an empty, disabled first choice on a required select", () => {
    const src = read(ADMIT_PAGE);
    const select = src.match(/<Select[^>]*name="admissionType"[^>]*>/)?.[0] ?? "";
    expect(select, "the admission type select").not.toBe("");
    expect(select).toContain('defaultValue=""');
    expect(select).toMatch(/\brequired\b/);
    expect(src, "Planned is no longer the default").not.toContain('defaultValue="Planned"');
    expect(src).toMatch(/<option value="" disabled>\s*Choose a type…\s*<\/option>\s*\{ADMISSION_TYPES\.map/);
    // A bed can still be held before the type is known.
    expect(src).toMatch(/formAction=\{reserveBed\} formNoValidate/);
  });

  test("in the browser: Admission Type opens on Choose a type…, and Confirm Admission with none chosen sends nothing", async ({
    page,
  }) => {
    const href = await openAdmitForm(page);
    await ensureFreeTile(page, href);
    const form = admitForm(page);

    const type = form.locator('select[name="admissionType"]');
    await expect(type, "nothing is chosen for the clerk").toHaveValue("");
    await expect(type).toHaveAttribute("required", "");
    const prompt = type.locator("option").first();
    await expect(prompt).toHaveText("Choose a type…");
    await expect(prompt).toBeDisabled();
    // Every type is still offered, in the same order.
    await expect(type.locator("option:not([disabled])")).toHaveText(ADMISSION_TYPES);
    // The label names the select.
    await expect(form.getByRole("combobox", { name: "Admission Type" })).toHaveCount(1);

    // Everything else filled as the desk fills it; Admitted On keeps its default (the advance is a deposit receipt after admission).
    const tile = freeTiles(form).first();
    await tile.click();
    await expect(tile.locator('input[name="bedId"]')).toBeChecked();
    await form.locator('input[name="attendantName"]').fill("Murali Krishnan");
    await form.locator('input[name="attendantPhone"]').fill("9840012345");
    const missing = () =>
      form.evaluate((f) =>
        [...(f as HTMLFormElement).elements]
          .filter((el) => (el as HTMLInputElement).willValidate && !(el as HTMLInputElement).validity.valid)
          .map((el) => el.getAttribute("name"))
      );
    expect(await missing(), "the admission type is the one thing left to choose").toEqual(["admissionType"]);

    // Pressed with no type: the browser refuses it, nothing is posted and the page stays.
    const posts: string[] = [];
    const seen = (r: { method(): string; url(): string }) => {
      if (r.method() === "POST") posts.push(r.url());
    };
    page.on("request", seen);
    try {
      await form.getByRole("button", { name: "Confirm Admission" }).click();
      await page.waitForTimeout(1_000);
    } finally {
      page.off("request", seen);
    }
    expect(posts, "Confirm Admission with no type sent nothing").toEqual([]);
    expect(new URL(page.url()).pathname).toBe(href);
    expect(await type.evaluate((el) => (el as HTMLSelectElement).validity.valueMissing)).toBe(true);

    // Once a type is chosen the form is complete (not sent: nobody is admitted here).
    await type.selectOption("Emergency");
    expect(await missing()).toEqual([]);

    // From the server: still awaiting admission.
    await page.goto(href);
    await pageShown(page);
    await expect(admitForm(page).getByRole("button", { name: "Confirm Admission" })).toBeVisible();
  });
});

/* ── Presentation: the shared set, no page breadcrumb ────────────────────── */

test.describe("Admission Requests and Admit Patient on the shared design system", () => {
  test("the source: no page breadcrumb, no beds Figure strip, the shared set, the form's button order", () => {
    const list = read(LIST_PAGE);
    const admit = read(ADMIT_PAGE);
    for (const [name, src] of [
      ["Admission Requests", list],
      ["Admit Patient", admit],
    ] as const) {
      expect(src, `${name}: no page breadcrumb`).not.toMatch(/\bbreadcrumb=/);
      // Type on the tokens (UI-43), the picker tiles included.
      expect(src, `${name}: font sizes are type tokens`).not.toMatch(/\btext-\[\d+(\.\d+)?px\]/);
    }
    // The worklist's figures are the shared figure card (WAVE-PLAN section 12), each request one identity cell.
    expect(list).not.toMatch(/<Figure\b|<FigureRule\b|<StatStrip\b/);
    expect(list).not.toMatch(/\bFigure(Rule)?\b[^;]*from "\.\.\/beds\/board-ui"/);
    // The summary cells are the Bed Board's (board-ui SummaryFigure: StatCell + FigureValue), no local copy.
    expect(list).toMatch(/\bSummaryFigure\b[^;]*from "\.\.\/beds\/board-ui"/);
    expect(list).toContain("<SummaryFigure");
    expect(list).not.toMatch(/function SummaryCell\b/);
    expect(list).toContain("<FigureValue");
    expect(list).toContain("<PatientCell");
    // What the admission knows is a rail list; the tile keeps its hook.
    expect(admit).toContain("<RailList");
    expect(admit).toContain("data-interactive");
    // The picker's blocked tiles take the Bed Board's tone per state (one map, BED_STATE_TONE), no local copy.
    expect(admit).toContain("TILE_BLOCKED[BED_STATE_TONE[b.state]]");
    expect(admit).not.toMatch(/const TILE_(OCCUPIED|RESERVED|CLEANING|UNAVAILABLE)\b/);
    // The form opens on NoImplicitSubmit; Reserve Selected Bed (formNoValidate) comes before Confirm Admission.
    const form = admit.slice(admit.indexOf("<form action={admitPatient}"));
    const guard = form.indexOf("<NoImplicitSubmit />");
    const reserve = form.indexOf("formAction={reserveBed} formNoValidate");
    const confirm = form.indexOf("Confirm Admission");
    expect(guard).toBeGreaterThan(-1);
    expect(reserve).toBeGreaterThan(guard);
    expect(confirm).toBeGreaterThan(reserve);
    // D8 (D-50): the way back is a button, so it reads in Title Case.
    expect(admit).toContain("Back to Requests");
    expect(admit).not.toContain("Back to requests");
    // D-50: the one-stay refusal's button to the ward record, in Title Case.
    expect(admit).toContain("Open Ward Record");
    expect(admit).not.toContain("Open ward record");
  });

  test("Admission Requests: one breadcrumb, the summary card, one identity cell per request, room by ward", async ({
    page,
  }) => {
    await signInAs(page, "front_desk");
    await page.goto("/admissions");
    await pageShown(page);
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Admission Requests");

    const summary = page.locator('section[aria-label="Admission summary"]');
    await expect(summary.locator(".microlabel")).toHaveText(SUMMARY_LABELS);
    await expect(summary.getByRole("img", { name: BEDS_OCCUPIED })).toHaveCount(1);

    const requests = page.getByRole("table", { name: "Admission requests" });
    if ((await requests.count()) > 0) {
      await expect(requests.locator("thead th")).toHaveText(["Patient", "Consultant", "Advised", "Waiting", "Status", "Action"]);
      const rows = requests.locator("tbody tr");
      const n = await rows.count();
      expect(n, "one row per request").toBeGreaterThan(0);
      for (let i = 0; i < n; i++) {
        const row = rows.nth(i);
        await expect(row.locator("[data-patient-cell]")).toHaveCount(1);
        await expect(row.getByText(ENCOUNTER_STATUS.admission_advised, { exact: true })).toBeVisible();
        await expect(row.getByRole("link", { name: "Admit", exact: true })).toHaveAttribute(
          "href",
          /^\/admissions\/\d+\/admit$/
        );
      }
      // The subtitle the dashboard check reads.
      await expect(page.locator("main")).toContainText(`${n} awaiting bed allocation`);
    } else {
      await expect(page.getByRole("heading", { name: "No admission requests" })).toBeVisible();
    }

    // Where there is room: every ward with its meter, said in words.
    const room = panel(page, /^Where There Is Room$/);
    const wards = room.getByRole("listitem");
    expect(await wards.count(), "at least one ward").toBeGreaterThan(0);
    await expect(room.getByRole("img", { name: BEDS_OCCUPIED })).toHaveCount(await wards.count());
  });

  test("Admit Patient: no page breadcrumb, the way back in the header, the picker's hooks, the rail list", async ({
    page,
  }) => {
    const href = await openAdmitForm(page);
    await ensureFreeTile(page, href);

    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    expect(await linksBeforeTitle(page, "/admissions"), "no page breadcrumb above the title").toBe(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Admit Patient");
    await expect(
      page.locator("#main-content").getByRole("link", { name: "Back to Requests", exact: true })
    ).toHaveAttribute("href", "/admissions");
    // One way back: no second link to the requests in the form's footer.
    await expect(page.locator('#main-content a[href="/admissions"]')).toHaveCount(1);

    // The picker: its legend in words, one section per ward with its h3 and meter.
    const picker = panel(page, /^Select a Bed$/);
    await expect(picker.getByRole("list", { name: "Legend" }).getByRole("listitem")).toHaveText([
      "Vacant",
      "Selected",
      "Occupied",
      "Discharge pending",
      "Unavailable",
    ]);
    const wards = picker.locator("section");
    const w = await wards.count();
    expect(w, "one section per ward").toBeGreaterThan(0);
    for (let i = 0; i < w; i++) {
      await expect(wards.nth(i).locator("h3")).toHaveCount(1);
      await expect(wards.nth(i).getByRole("img", { name: BEDS_OCCUPIED })).toHaveCount(1);
    }

    // Each free bed: a label whose direct child is the radio, the bed number its first line, the tile's hook.
    const form = admitForm(page);
    const tiles = freeTiles(form);
    const facts = await tiles.evaluateAll((labels) =>
      labels.map((l) => ({
        radioIsChild: l.querySelector('input[name="bedId"]')?.parentElement === l,
        firstLine: ((l as HTMLElement).innerText ?? "").split("\n")[0].trim(),
        hook: l.querySelectorAll("[data-interactive]").length,
      }))
    );
    expect(facts.length).toBeGreaterThan(0);
    for (const f of facts) {
      expect(f.radioIsChild, "the radio is the label's own child").toBe(true);
      expect(f.firstLine, "the bed number first").not.toBe("");
      expect(f.firstLine, "the bed number first, then the tariff").not.toMatch(/₹|\/day/);
      expect(f.hook, "one [data-interactive] tile").toBe(1);
    }

    // The buttons, in order: the disabled default, Reserve Selected Bed, Confirm Admission.
    const submits = await form.evaluate((f) =>
      [...(f as HTMLFormElement).elements]
        .filter((el): el is HTMLButtonElement => el instanceof HTMLButtonElement && el.type === "submit")
        .map((b) => (b.disabled ? "(disabled)" : (b.textContent ?? "").trim()))
    );
    expect(submits).toEqual(["(disabled)", "Reserve Selected Bed", "Confirm Admission"]);

    // This Admission: the rail list's captions, and the Selected Bed well filling in when a bed is chosen.
    const rail = panel(page, /^This Admission$/);
    await expect(rail.locator("dl > div > dt")).toHaveText([
      "Advised By",
      "Department",
      "Payer",
      "Selected Bed",
      "Where The Advance Goes",
    ]);
    await tiles.first().click();
    await expect(tiles.first().locator('input[name="bedId"]')).toBeChecked();
    await expect(rail.getByText(/^No bed chosen yet\./)).toBeHidden();
    // The chosen ward's tariff shows; the other wards' readouts stay hidden (pure CSS on the form).
    await expect(rail.getByText(/\/day$/).filter({ visible: true }).first()).toBeVisible();
  });
});
