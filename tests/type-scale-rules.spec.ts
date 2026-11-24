import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * UI-43 (type scale, approved "ready"): a CI grep against new `text-[Npx]`
 * literals. The type scale lives in globals.css as tokens (text-page-title,
 * text-section-title, text-card-title, text-kpi, text-kpi-sm, text-body,
 * text-body-sm, text-label, text-caption, text-micro; DESIGN-SYSTEM 2.5).
 * Screens still carry one-off sizes from before the scale; the waves move them
 * to the tokens screen by screen. This spec stops the drift growing meanwhile:
 *
 * 1. Every arbitrary font size in src (`text-[13px]`, `sm:text-[13px]`,
 *    `text-[length:13px]`, and the rem and em forms) is one that was already
 *    in use when the rule was written (22 Oct 2026, claude/ds-areas-base). A
 *    new size fails here: use a token, or one of the listed sizes if no token
 *    fits.
 * 2. Text under 11px (UI_REVIEW UI-43: "nothing on screen below 11") stays in
 *    the files that have it today. A file that gains it fails here. The list
 *    only shrinks: when a wave moves a file off those sizes, delete its line.
 *
 * Changing either list is a type-scale decision, not a fix for a failing
 * test. Static, from the source: no page, no server, no database.
 */

const REPO = path.resolve(__dirname, "..");
const SRC = path.join(REPO, "src");

/** Every arbitrary font size in use on 22 Oct 2026 (29 in px, 2 in em). Do not add to it. */
const ALLOWED_SIZES = new Set([
  "8.5px",
  "9px",
  "9.5px",
  "10px",
  "10.5px",
  "11px",
  "11.5px",
  "12px",
  "12.5px",
  "13px",
  "13.5px",
  "14px",
  "15px",
  "16px",
  "17px",
  "18px",
  "19px",
  "20px",
  "21px",
  "22px",
  "24px",
  "25px",
  "26px",
  "27px",
  "28px",
  "30px",
  "32px",
  "34px",
  "36px",
  // A unit's size relative to its figure (ui/stat.tsx FigureValue and similar).
  "0.6em",
  "0.62em",
]);

/**
 * The files that carry text under 11px today (prints keep their own scale, so
 * the print routes and print-layout.tsx are here too). Only ever remove lines.
 */
const SMALL_TEXT_FILES = new Set([
  "src/app/(app)/admissions/[encounterId]/admit/page.tsx",
  "src/app/(app)/beds/board-ui.tsx",
  "src/app/(app)/beds/page.tsx",
  "src/app/(app)/billing/[encounterId]/page.tsx",
  "src/app/(app)/billing/_lib/figures.tsx",
  "src/app/(app)/billing/history/page.tsx",
  "src/app/(app)/billing/page.tsx",
  "src/app/(app)/doctor/_lib/clinical-ui.tsx",
  "src/app/(app)/doctor/_lib/doc-block.tsx",
  "src/app/(app)/doctor/_lib/vitals.tsx",
  "src/app/(app)/doctor/inpatients/page.tsx",
  "src/app/(app)/emergency/new/page.tsx",
  "src/app/(app)/emergency/page.tsx",
  "src/app/(app)/insurance/[encounterId]/page.tsx",
  "src/app/(app)/insurance/_lib/ui.tsx",
  "src/app/(app)/insurance/claims/[encounterId]/page.tsx",
  "src/app/(app)/insurance/claims/page.tsx",
  "src/app/(app)/insurance/page.tsx",
  "src/app/(app)/lab/_lib/ui.tsx",
  "src/app/(app)/mrd/[encounterId]/page.tsx",
  "src/app/(app)/nurse/inpatients/page.tsx",
  "src/app/(app)/patients/[id]/book-opd/page.tsx",
  "src/app/(app)/patients/new/page.tsx",
  "src/app/(app)/pharmacy/[encounterId]/page.tsx",
  "src/app/(app)/pharmacy/indents/page.tsx",
  "src/app/(app)/pharmacy/page.tsx",
  "src/app/(app)/pharmacy/stock/page.tsx",
  "src/app/(app)/reports/_lib/report-ui.tsx",
  "src/app/(app)/reports/_panels/census.tsx",
  "src/app/(app)/reports/_panels/clinical-mix.tsx",
  "src/app/(app)/reports/_panels/revenue.tsx",
  "src/app/(app)/reports/page.tsx",
  "src/app/(print)/print/bill/[encounterId]/page.tsx",
  // The day's collections, the receipt slip and the refund voucher (billing payments, 24 Nov 2026): prints, on the print scale.
  "src/app/(print)/print/collections/page.tsx",
  "src/app/(print)/print/discharge-summary/[encounterId]/page.tsx",
  // The inpatient summary (feedback Step 3) and the payslip (Step 5f): prints, on the print scale.
  "src/app/(print)/print/ipd-summary/[admissionId]/page.tsx",
  "src/app/(print)/print/lab-report/[labOrderId]/page.tsx",
  "src/app/(print)/print/payslip/[lineId]/page.tsx",
  "src/app/(print)/print/prescription/[encounterId]/page.tsx",
  "src/app/(print)/print/radiology-report/[orderId]/page.tsx",
  "src/app/(print)/print/receipt/[id]/page.tsx",
  "src/app/(print)/print/refund/[id]/page.tsx",
  "src/app/login/page.tsx",
  "src/app/login/user-picker.tsx",
  "src/components/allergy-status.tsx",
  "src/components/header-menus.tsx",
  "src/components/print-layout.tsx",
  "src/components/result-corrections.tsx",
  "src/components/template-view.tsx",
  "src/components/ui/ledger-row.tsx",
]);

/**
 * An arbitrary font size: `text-[` then an optional `length:` hint, a number
 * and a unit. Not preceded by a word character or a hyphen, so a variant
 * (`sm:`, `[&_svg]:`, `!`) still counts but `context-[13px]` does not. Colours
 * (`text-[#94a3b8]`) and variables (`text-[var(--x)]`) are not sizes.
 */
const SIZE = /(?<![\w-])text-\[(?:length:)?(\d+(?:\.\d+)?(?:px|rem|em))\]/g;

type Hit = { file: string; line: number; size: string };

/** Every arbitrary font size in a source text. */
function sizesIn(source: string, file = "sample"): Hit[] {
  const hits: Hit[] = [];
  source.split(/\r?\n/).forEach((text, i) => {
    for (const m of text.matchAll(SIZE)) hits.push({ file, line: i + 1, size: m[1] });
  });
  return hits;
}

/** Text under 11px. */
const small = (size: string) => size.endsWith("px") && Number.parseFloat(size) < 11;

function sourceFiles(): string[] {
  return (fs.readdirSync(SRC, { recursive: true, encoding: "utf8" }) as string[])
    .map((f) => f.replace(/\\/g, "/"))
    .filter((f) => /\.(tsx|ts|jsx|js|css)$/.test(f))
    .map((f) => `src/${f}`)
    .sort();
}

const hits = (): Hit[] =>
  sourceFiles().flatMap((file) => sizesIn(fs.readFileSync(path.join(REPO, file), "utf8"), file));

test("UI-43: no new arbitrary font size in src (use a type token)", () => {
  const all = hits();
  expect(all.length, "the scan finds the sizes in use").toBeGreaterThan(0);
  const fresh = all.filter((h) => !ALLOWED_SIZES.has(h.size)).map((h) => `${h.file}:${h.line} text-[${h.size}]`);
  expect(fresh, "sizes outside the type scale and the 22 Oct list").toEqual([]);
});

test("UI-43: text under 11px stays in the files that have it today", () => {
  const files = [...new Set(hits().filter((h) => small(h.size)).map((h) => h.file))];
  const fresh = files.filter((f) => !SMALL_TEXT_FILES.has(f));
  expect(fresh, "files that gained text under 11px").toEqual([]);
  // Not a failure: files that no longer have it can leave the list.
  const gone = [...SMALL_TEXT_FILES].filter((f) => !files.includes(f));
  if (gone.length) test.info().annotations.push({ type: "prune", description: gone.join(", ") });
});

test("UI-43: the scan sees sizes behind variants and hints, and nothing else", () => {
  const sample = [
    '<p className="text-[13px] sm:text-[14.5px] [&_svg]:text-[9px] !text-[2rem]" />',
    '<p className="text-[length:10px] text-[0.6em]" />',
    '<p className="text-[#94a3b8] text-[var(--x)] context-[13px] text-label" />',
    '<p className="text-[12px]/[16px]" />',
  ].join("\n");
  expect(sizesIn(sample).map((h) => `${h.line}:${h.size}`)).toEqual([
    "1:13px",
    "1:14.5px",
    "1:9px",
    "1:2rem",
    "2:10px",
    "2:0.6em",
    "4:12px",
  ]);
  expect(["9px", "10.5px", "11px", "0.6em"].map(small)).toEqual([true, true, false, false]);
  expect(ALLOWED_SIZES.has("14.5px"), "a size never in use is not allowed").toBe(false);
});
