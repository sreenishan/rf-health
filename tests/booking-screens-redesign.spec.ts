import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Wave 2 (front desk), the booking screens: the appointment (/appointments/[id]),
 * the booking form (/appointments/new) and Book OPD Visit
 * (/patients/[id]/book-opd), plus the owner-approved items that live on them.
 *
 *  UI-B2-PREFILL  (owner's Batch 2 "pre-fills") An appointment's arrival
 *         "Billed to" no longer pre-selects Cash: on the appointment and on
 *         Book OPD Visit's "Arrival billed to", the select opens on a
 *         disabled "Choose a payer…" and stays required (UI-14). Back from an
 *         arrival held for confirmation, the payer chosen is kept.
 *  D-50   (UI-49, approved A) Buttons in Title Case on these screens ("Back
 *         to Day Grid", "Mark Arrived as a Second Visit", "Patient Record",
 *         "Back to Appointments", "Back to Patient Record", "Book Second
 *         Visit", "Change Patient"). Specs press them by name, which
 *         Playwright matches without case.
 *  One figure card  The appointment's facts are the follow-up record's
 *         card: a named section ("Appointment summary"), values on the shared
 *         figure scale (FigureValue xs), an icon on every cell.
 *  One notice  The held-back and refusal warnings of the wave (the booking
 *         screens' refusals and "already has an open visit today", the likely
 *         duplicate registration, My Account's password alert) are one shared
 *         piece, ui/notice.tsx, promoted from the booking screens' local copy.
 *
 * The rules over the source run without a browser; the rest are page views.
 * READ ONLY: sign-ins and page views (nothing is booked, arrived or changed).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const APPOINTMENT = "src/app/(app)/appointments/[id]/page.tsx";
const NEW = "src/app/(app)/appointments/new/page.tsx";
const BOOK_OPD = "src/app/(app)/patients/[id]/book-opd/page.tsx";
const SCHEDULING_UI = "src/app/(app)/appointments/_lib/scheduling-ui.tsx";
const REGISTER = "src/app/(app)/patients/new/page.tsx";
const ACCOUNT = "src/app/(app)/account/page.tsx";

/** The JSX of the one `<form action={markArrived}>` in a source file, up to its closing tag. */
function arrivalForms(src: string): string[] {
  return [...src.matchAll(/<form action=\{markArrived\}[\s\S]*?<\/form>/g)].map((m) => m[0]);
}

/* ── UI-B2-PREFILL: the arrival's payer starts empty ─────────────────────── */

test.describe("UI-B2-PREFILL: an appointment's arrival does not pre-select Cash", () => {
  test("the source: both arrival forms open on 'Choose a payer…' and choose nothing (no browser)", () => {
    for (const file of [APPOINTMENT, BOOK_OPD]) {
      const forms = arrivalForms(read(file));
      expect(forms, `${file}: its arrival form`).toHaveLength(1);
      const form = forms[0];
      expect(form, `${file}: the payer select stays required`).toMatch(/<Select name="payerId" required/);
      expect(form, `${file}: a disabled prompt first`).toMatch(/<option value="" disabled>\s*Choose a payer…\s*<\/option>/);
      expect(form, `${file}: no Cash default`).not.toMatch(/defaultPayer/);
    }
    // The appointment keeps a payer only when it comes back from a held arrival.
    const appointment = read(APPOINTMENT);
    expect(appointment).toMatch(/const arrivalPayer = payers\.find\(\(p\) => String\(p\.id\) === sp\.payerId\);/);
    expect(appointment).toMatch(/defaultValue=\{arrivalPayer \? String\(arrivalPayer\.id\) : ""\}/);
    expect(appointment, "no cash payer looked up for the arrival").not.toMatch(/type === "cash"\) \?\? payers\[0\]/);
  });

  test("in the browser: an appointment still to arrive opens its Billed to on the prompt", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/appointments?view=list&status=awaiting");
    await pageShown(page);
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
      await pageShown(page);
      if ((await page.getByRole("button", { name: "Mark Arrived", exact: true }).count()) === 0) continue;
      found = true;
      const payer = page.locator('select[name="payerId"]');
      await expect(payer).toHaveCount(1);
      await expect(payer).toHaveValue("");
      await expect(payer).toHaveAttribute("required", "");
      await expect(payer.locator("option").first()).toHaveText("Choose a payer…");
      await expect(payer.locator("option").first()).toHaveJSProperty("disabled", true);
      break;
    }
    test.skip(!found, "no appointment still to arrive in the demo data");
  });
});

/* ── One notice look across the wave ─────────────────────────────────────── */

test("one Notice: the booking refusals, the duplicate registration and the password alert share ui/notice (no browser)", () => {
  const shared = read("src/components/ui/notice.tsx");
  expect(shared).toMatch(/export function Notice\b/);
  expect(shared, "server-compatible").not.toMatch(/^\s*["']use client["']/);
  expect(read(SCHEDULING_UI), "no local copy left in scheduling-ui").not.toMatch(/function Notice\b/);
  for (const file of [APPOINTMENT, NEW, BOOK_OPD, REGISTER, ACCOUNT]) {
    const src = read(file);
    expect(src, `${file} imports the shared Notice`).toContain('import { Notice } from "@/components/ui/notice";');
    // The hand-made warn callout with a 32px icon tile is gone.
    expect(src, `${file}: no hand-made icon tile`).not.toMatch(/h-\[32px\] w-\[32px\][^"]*border-warn-border/);
  }
  // The hooks the specs read stay on the notices.
  expect(read(REGISTER)).toMatch(/<Notice\s+tone="warn"\s+role="alert"/);
  expect(read(ACCOUNT)).toMatch(/<Notice\s+tone="warn"\s+role="alert"\s+data-password-change-required/);
});

/* ── One figure card for a record's facts ────────────────────────────────── */

test("the appointment's facts are the follow-up record's card: a named section, values on FigureValue xs (no browser)", () => {
  const appointment = read(APPOINTMENT);
  const followUp = read("src/app/(app)/follow-ups/[id]/page.tsx");
  expect(appointment, "no local fact class").not.toMatch(/const FACT\b/);
  expect(appointment).toContain('<section aria-label="Appointment summary"');
  expect(followUp).toContain('<section aria-label="Follow-up summary"');
  for (const src of [appointment, followUp]) {
    expect(src).toMatch(/<FigureValue[^>]*size="xs"/);
    expect(src).toMatch(/<StatCell label="Status" icon=\{</);
  }
});

test("in the browser: the appointment's summary keeps its Status hook beside the pill", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto("/appointments?view=list");
  await pageShown(page);
  const href = await page.locator('a[href^="/appointments/"]').evaluateAll(
    (as) => as.map((a) => a.getAttribute("href") ?? "").find((h) => /^\/appointments\/\d+$/.test(h)) ?? ""
  );
  test.skip(!href, "no appointment in the demo data");
  await page.goto(href);
  await pageShown(page);
  const summary = page.getByRole("region", { name: "Appointment summary" });
  await expect(summary).toBeVisible();
  await expect(summary.getByText("Status", { exact: true })).toHaveCount(1);
  await expect(summary.getByText("Status", { exact: true }).locator("..")).toContainText(
    /Booked|Confirmed|Arrived|Seen|Cancelled|No-show/i
  );
});

/* ── One chip size, one toolbar Clear Filters ────────────────────────────── */

test("the booking chips have the shared filter chips' size; one toolbar Clear Filters (no browser)", () => {
  const size = /inline-flex h-\[30px\] items-center gap-\[6px\] whitespace-nowrap rounded-full border px-\[11px\] text-label motion-safe:transition-colors pointer-coarse:h-\[36px\]/;
  expect(read("src/components/ui/filter-chips.tsx")).toMatch(size);
  expect(read(SCHEDULING_UI), "ChoiceChips, class for class").toMatch(size);
  // The toolbars of /patients and /follow-ups share one Clear Filters (UI-50 target, X icon).
  for (const file of ["src/app/(app)/patients/page.tsx", "src/app/(app)/follow-ups/page.tsx"]) {
    expect(read(file), file).toContain('import { ClearFiltersLink } from "@/components/clear-filters-link";');
  }
  expect(read("src/components/clear-filters-link.tsx")).toContain("pointer-coarse:min-h-[40px]");
});

/* ── D-50 (UI-49): Title Case buttons on the booking screens ─────────────── */

test("D-50: the booking screens' buttons read in Title Case; the old casings are gone (no browser)", () => {
  const screens: [string, string[], RegExp[]][] = [
    [APPOINTMENT, ["Back to Day Grid", "Mark Arrived as a Second Visit", "Patient Record"], [/>\s*Back to day grid\s*</, /Mark arrived as a second visit\s*<\/SubmitButton>/, />\s*Patient record\s*</]],
    [NEW, ["Back to Day Grid", "Back to Appointments"], [/>\s*Back to day grid\s*</, />\s*Back to appointments\s*</]],
    [BOOK_OPD, ["Back to Patient Record", "Book Second Visit"], [/>\s*Back to patient record\s*</, />\s*Book second visit\s*</]],
    [SCHEDULING_UI, ["Change Patient"], [/>\s*Change patient\s*</]],
  ];
  for (const [file, now, before] of screens) {
    const src = read(file);
    for (const label of now) expect(src, `${file}: ${label}`).toContain(label);
    for (const old of before) expect(src, `${file}: ${old}`).not.toMatch(old);
  }
});
