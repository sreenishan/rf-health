import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Wave 2 (front desk), the booking screens: Book OPD Visit
 * (/patients/[id]/book-opd) and the shared patient picker, plus the
 * owner-approved items that live on them.
 *
 *  D-50   (UI-49, approved A) Buttons in Title Case on these screens ("Back
 *         to Patient Record", "Book Second Visit", "Change Patient"). Specs
 *         press them by name, which Playwright matches without case.
 *  One figure card  A record's facts are on the shared card: a named section
 *         ("Follow-up summary"), values on the shared figure scale
 *         (FigureValue xs), an icon on every cell.
 *
 * The appointment screens (/appointments/[id], /appointments/new) and the
 * appointment arrival's payer prompt (UI-B2-PREFILL) were retired with patient
 * appointments on 17 Nov 2026 (hospital feedback step 2); their tests were
 * removed with them. Book OPD Visit no longer carries an appointment arrival.
 *
 * The wave's cross-screen rules (one Notice, one way back, one primary per
 * action, one chip size, one toolbar Clear Filters) are in
 * front-desk-consistency-rules.spec.ts.
 *
 * Rules over the source, run without a browser.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const BOOK_OPD = "src/app/(app)/patients/[id]/book-opd/page.tsx";
const SCHEDULING_UI = "src/components/scheduling-ui.tsx";

test("Book OPD Visit carries no appointment arrival any more (no browser)", () => {
  expect(read(BOOK_OPD)).not.toMatch(/<form action=\{markArrived\}/);
});

/* ── One figure card for a record's facts ────────────────────────────────── */

test("the follow-up record's facts are one figure card: a named section, values on FigureValue xs (no browser)", () => {
  const followUp = read("src/app/(app)/follow-ups/[id]/page.tsx");
  expect(followUp, "no local fact class").not.toMatch(/const FACT\b/);
  expect(followUp).toContain('<section aria-label="Follow-up summary"');
  expect(followUp).toMatch(/<FigureValue[^>]*size="xs"/);
  expect(followUp).toMatch(/<StatCell label="Status" icon=\{/);
});

/* ── D-50 (UI-49): Title Case buttons on the booking screens ─────────────── */

test("D-50: the booking screens' buttons read in Title Case; the old casings are gone (no browser)", () => {
  const screens: [string, string[], RegExp[]][] = [
    [BOOK_OPD, ["Back to Patient Record", "Book Second Visit"], [/>\s*Back to patient record\s*</, />\s*Book second visit\s*</]],
    [SCHEDULING_UI, ["Change Patient"], [/>\s*Change patient\s*</]],
  ];
  for (const [file, now, before] of screens) {
    const src = read(file);
    for (const label of now) expect(src, `${file}: ${label}`).toContain(label);
    for (const old of before) expect(src, `${file}: ${old}`).not.toMatch(old);
  }
});
