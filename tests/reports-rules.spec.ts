import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { columnGap, dayTicks, printsValues } from "../src/app/(app)/reports/_lib/day-ticks";

/**
 * Wave 7, track 3: Reports & MIS (/reports) on the shared design system, read
 * from the source and the pure tick rules (no server, no browser). The browser
 * half is tests/reports-redesign.spec.ts.
 *
 *  - UI-51 (ready, Batch 2): the daily charts are 72px tall with day ticks
 *    under them (every day up to a fortnight, about ten labels past that, the
 *    latest day always labelled), each day's count printed up to a fortnight,
 *    and the caption under a chart at 11px.
 *  - WAVE-PLAN section 12: the reports' own Figure, FigureRule, Meter and
 *    PanelTitle are gone; a reading is the shared StatValue (in the "as of
 *    now" card, the shared figure cell StatCell with FigureValue, the OPD
 *    Queue's card), a proportion the
 *    shared Progress (with the same words), the period presets the shared
 *    SegmentedNav. RankBar and SplitBar stay in report-ui.tsx exactly as
 *    released, because the released dashboard imports them; Reports itself no
 *    longer draws them.
 *  - Hooks other specs read are kept: the "Period" navigation and its GET form
 *    (dashboard.spec), the consultant table's caption and first text node
 *    (transfers.spec), the panel titles and the "N in · N out", "N Visits" and
 *    "Billed Gross" readings (dashboard.spec).
 *  - D-39 (approved A): the laboratory backlog line "Awaiting validation"
 *    reads "Awaiting release", as the lab screens and the dashboard's work
 *    queue do (Wave 5). Its label only: the count and the field it reads are
 *    unchanged.
 */

const REPO = path.resolve(__dirname, "..");
const DIR = "src/app/(app)/reports";
const read = (p: string) => fs.readFileSync(path.join(REPO, DIR, p), "utf8");
/** The source without its comments, for rules about what the screen draws. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

const PANELS = ["census", "opd", "revenue", "diagnostics", "clinical-mix"].map((p) => `_panels/${p}.tsx`);
const SCREEN = ["page.tsx", "_lib/report-ui.tsx", "_lib/range-control.tsx", "_lib/day-ticks.ts", ...PANELS];

/** `count` consecutive day keys from `first` (yyyy-mm-dd), as the series carry them. */
function keysFrom(first: string, count: number): string[] {
  const d = new Date(`${first}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(d.getTime() + i * 86_400_000);
    return day.toISOString().slice(0, 10);
  });
}

/* ── UI-51: the day ticks ─────────────────────────────────────────────────── */

test("UI-51: a week or less is labelled by weekday, every day", () => {
  // 17 to 23 Oct 2026 run Saturday to Friday.
  expect(dayTicks(keysFrom("2026-10-17", 7))).toEqual(["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]);
  expect(dayTicks(keysFrom("2026-10-23", 1))).toEqual(["Fri"]);
  expect(dayTicks([])).toEqual([]);
});

test("UI-51: up to a fortnight every day carries its date", () => {
  expect(dayTicks(keysFrom("2026-10-10", 14))).toEqual(
    ["10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23"]
  );
  // Across a month end the date restarts at 1.
  expect(dayTicks(keysFrom("2026-09-27", 8))).toEqual(["27", "28", "29", "30", "1", "2", "3", "4"]);
});

test("UI-51: past a fortnight about ten days are labelled, counted back from the last", () => {
  for (const days of [15, 30, 31, 90, 92, 180, 366, 367]) {
    const keys = keysFrom("2025-10-22", days);
    const ticks = dayTicks(keys);
    expect(ticks, `${days} days`).toHaveLength(days);
    const labelled = ticks.map((t, i) => (t === null ? -1 : i)).filter((i) => i >= 0);
    expect(labelled.length, `${days} days: about ten labels`).toBeGreaterThanOrEqual(8);
    expect(labelled.length, `${days} days: about ten labels`).toBeLessThanOrEqual(11);
    expect(ticks[days - 1], `${days} days: the latest day is labelled`).toBe(String(Number(keys[days - 1].slice(8))));
    // Evenly spaced: every gap between two labels is the same step.
    const steps = new Set(labelled.slice(1).map((v, i) => v - labelled[i]));
    expect(steps.size, `${days} days: one step`).toBe(1);
  }
});

test("UI-51: a count prints its value per day up to a fortnight; an amount never does", () => {
  expect(printsValues(1, false)).toBe(true);
  expect(printsValues(7, false)).toBe(true);
  expect(printsValues(14, false)).toBe(true);
  expect(printsValues(15, false)).toBe(false);
  expect(printsValues(7, true)).toBe(false);
});

test("UI-51: the column gap narrows as the period grows, so a long period never widens the panel", () => {
  expect(columnGap(1)).toBe("gap-[4px]");
  expect(columnGap(31)).toBe("gap-[4px]");
  expect(columnGap(32)).toBe("gap-[2px]");
  expect(columnGap(92)).toBe("gap-[2px]");
  expect(columnGap(93)).toBe("gap-0");
  expect(columnGap(367)).toBe("gap-0");
  // The gaps alone fit a 320px chart (a 390px phone, less the gutters) at every length.
  for (const days of [7, 31, 92, 367]) {
    const px = Number(columnGap(days).match(/\d+/)?.[0] ?? 0);
    expect((days - 1) * px, `${days} days`).toBeLessThanOrEqual(320);
  }
});

test("UI-51: the daily chart is 72px tall by default, with ticks on every chart of the screen, and its caption is 11px", () => {
  const ui = code("_lib/report-ui.tsx");
  expect(ui).toMatch(/export function DayBars\(\{[\s\S]*?height = 72,/);
  // Each bar keeps its hover title and the chart its one spoken summary.
  expect(ui).toContain("title={`${p.key} · ${show(p.value)}`}");
  expect(ui).toContain('aria-label={`${series.total} across ${n} days`}');
  // The ticks are hidden from screen readers (they repeat the titles).
  expect(ui).toMatch(/\{ticks && \(\s*<div aria-hidden/);
  // TrendCaption on the 11px token, not 10.5px.
  expect(ui).toMatch(/export function TrendCaption[\s\S]*?className="mt-\[8px\] flex items-baseline justify-between gap-\[12px\] text-micro text-ink-3"/);
  expect(ui).not.toContain("10.5px");

  const charts = PANELS.flatMap((p) => [...code(p).matchAll(/<DayBars\b[\s\S]*?\/>/g)].map((m) => `${p}: ${m[0]}`));
  expect(charts.length, "census 2, OPD 1, revenue 1, lab 1, radiology 1").toBe(6);
  for (const c of charts) {
    expect(c, "every chart prints its ticks").toMatch(/\bticks\b/);
    expect(c, "no chart is drawn shorter than the 72px default").not.toMatch(/height=/);
  }
});

/* ── WAVE-PLAN section 12: the shared set in place of the reports' copies ── */

test("the reports' own Figure, FigureRule, Meter and PanelTitle are gone; nothing on the screen draws them", () => {
  const ui = code("_lib/report-ui.tsx");
  for (const name of ["Figure", "FigureRule", "Meter", "PanelTitle", "NoData"]) {
    expect(ui, `report-ui declares no ${name}`).not.toMatch(new RegExp(`function ${name}\\b`));
  }
  for (const file of ["page.tsx", ...PANELS]) {
    const src = code(file);
    expect(src, `${file}: no local figure, rule, meter or hand-rolled panel title`).not.toMatch(
      /<(Figure|FigureRule|Meter|PanelTitle|NoData)\b/
    );
    expect(src, `${file}: Reports draws its proportions with the shared Progress`).not.toMatch(/<(RankBar|SplitBar)\b/);
    expect(src, `${file}: no local TONE_FILL map`).not.toMatch(/const TONE_FILL\b/);
  }
});

test("RankBar and SplitBar stay exactly as released, for the released dashboard that imports them", () => {
  const ui = read("_lib/report-ui.tsx");
  // The released class strings, byte for byte (dashboard/_components/specialty-table.tsx and activity.tsx).
  expect(ui).toContain('const w = max <= 0 ? 0 : Math.max(value > 0 ? 3 : 0, (value / max) * 100);');
  expect(ui).toContain('<span className={cn("flex h-1.5 w-full min-w-[40px] overflow-hidden bg-line", className)}>');
  expect(ui).toContain('className={cn("block h-full", tone === "warn" ? "bg-warn" : "bg-ink-2")}');
  expect(ui).toContain('aria-label={`payer ${payer}, patient ${patient}`}');
  expect(ui).toContain('className={cn("flex h-1.5 w-full overflow-hidden rounded-[1px] bg-line", className)}');
  expect(ui).toContain('<span className="block h-full bg-line-2" style={{ width: `${payerPct}%` }} />');
  expect(ui).toContain('<span className="block h-full flex-1 bg-ink" />');
});

test("readings are the shared figure cell; proportions the shared Progress, announced in the same words", () => {
  const page = code("page.tsx");
  // The "as of now" card is the OPD Queue's figure card: StatCell cells with a FigureValue, no local cell copy.
  expect(page).toContain('import { FigureValue, StatCell, type FigureTone } from "@/components/ui/stat";');
  expect(page).toContain("<StatCell label={label}>");
  expect(page).toContain('<FigureValue value={value} unit={unit} size="md" tone={tone} />');
  expect(page).not.toContain("NowCell");
  expect(page).toContain('import { Progress } from "@/components/ui/progress";');
  for (const label of [
    "Inpatients Now",
    "Occupancy",
    "Admissions Today",
    "Discharges Today",
    "Avg Length of Stay",
    "Current Stays",
  ]) {
    expect(page, label).toMatch(new RegExp(`<Reading\\s+label="${label}"`));
  }
  expect(page).toContain('label: "occupied"');
  expect(page).toContain('label: "discharge pending"');

  const revenue = code("_panels/revenue.tsx");
  expect(revenue).toContain('label="Billed Gross"');
  // Who pays: the released words of the split, now on the shared bar.
  expect(revenue).toContain("label={`payer ${payerShare}, patient ${patientShare}`}");
  expect(revenue).toContain("label={`payer ${r.payerShare}, patient ${r.patientShare}`}");

  const census = code("_panels/census.tsx");
  expect(census).toContain('<Progress');
  expect(census).toContain("right={`${census.admissionsInPeriod} in · ${census.dischargesInPeriod} out · ");

  const opd = code("_panels/opd.tsx");
  expect(opd).toContain("label: ENCOUNTER_STATUS[s.status]");
  expect(opd).toContain("tone: STATUS_TONE[s.status]");

  const mix = code("_panels/clinical-mix.tsx");
  expect(mix).toContain('label: "coded"');
  expect(mix).toContain('label: "uncoded"');
});

test("the period presets are the shared SegmentedNav named Period; the custom dates stay a plain GET form", () => {
  const control = code("_lib/range-control.tsx");
  expect(control).toContain('import { SegmentedNav } from "@/components/ui/segmented-nav";');
  expect(control).toMatch(/<SegmentedNav\s+label="Period"/);
  expect(control).toContain("href: `${basePath}?from=${p.from}&to=${p.to}${hash}`");
  expect(control).toContain("current: range.fromKey === p.from && range.toKey === p.to");
  expect(control).toMatch(/<form\s+method="get"\s+action=\{`\$\{basePath\}\$\{hash\}`\}/);
  expect(control).toMatch(/name="from"\s+defaultValue=\{range\.fromKey\}\s+max=\{range\.toKey\}/);
  expect(control).toMatch(/name="to"\s+defaultValue=\{range\.toKey\}/);
  expect(control).toMatch(/<Button type="submit" variant="secondary"[^>]*>\s*Apply\s*<\/Button>/);
  // The type the dashboard imports is still exported.
  expect(control).toContain("export type RangePreset = { label: string; from: string; to: string; days: number };");
});

/* ── D-39: the laboratory releases ────────────────────────────────────────── */

test("D-39: the laboratory backlog says Awaiting release; nothing on the panel says validation", () => {
  const diag = code("_panels/diagnostics.tsx");
  expect(diag).toContain('<Backlog label="Awaiting release" value={lab.awaitingValidation} of={lab.ordered} />');
  // The released reading keeps its D-39 word.
  expect(diag).toMatch(/<StatValue\s+label="Released"\s+value=\{lab\.validated\}/);
  // Only the data's field names may still say it, never a word the panel shows.
  const shown = diag.replace(/\blab\.(awaitingValidation|validated)\b/g, "");
  expect(shown, "no label, note or message says validation").not.toMatch(/validat/i);
});

/* ── Hooks other specs read, and the screen's hygiene ─────────────────────── */

test("the hooks the dashboard and transfer specs read are kept", () => {
  const opd = code("_panels/opd.tsx");
  expect(opd).toContain('<caption className="sr-only">Out-patient visits by consultant</caption>');
  expect(opd).toContain('<caption className="sr-only">Out-patient visits by department</caption>');
  // transfers.spec reads the consultant's name as the cell's first text node, and the count as the next cell.
  // (The name wraps between its words, so a long one never widens the half-panel table.)
  expect(opd).toMatch(/<TD>\s*\{c\.label\}/);
  expect(opd).toMatch(/\{c\.label\}[\s\S]*?<\/TD>\s*<TD numeric[^>]*>\s*\{c\.count\}\s*<\/TD>/);
  // dashboard.spec: "N Visits" in the OPD panel's header (the number before the word).
  expect(opd).toContain('actions={<HeaderFigure value={opd.total} label="Visits" />}');
  const ui = code("_lib/report-ui.tsx");
  expect(ui).toMatch(/labelFirst \? \([\s\S]*?\{word\}\s*\{figure\}[\s\S]*?\) : \([\s\S]*?\{figure\}\s*\{word\}/);
  // The panels keep their titles (dashboard.spec finds them by heading name).
  for (const [file, title] of [
    ["_panels/census.tsx", "Census & Occupancy"],
    ["_panels/opd.tsx", "OPD Activity"],
    ["_panels/revenue.tsx", "Revenue"],
    ["_panels/diagnostics.tsx", "Diagnostics"],
    ["_panels/clinical-mix.tsx", "Clinical Mix"],
  ] as const) {
    expect(code(file), file).toContain(`title="${title}"`);
  }
});

test("no page breadcrumb, no em dash, and type on the scale tokens (no px font literals)", () => {
  expect(code("page.tsx")).not.toMatch(/breadcrumb/i);
  for (const file of SCREEN) {
    expect(read(file), `${file}: no em dash`).not.toContain("—");
    expect(code(file), `${file}: no px font size literal`).not.toMatch(/\btext-\[\d+(\.\d+)?px\]/);
    // No panel header is a hand-rolled <header>: dashboard.spec reads the panel's one header.
    expect(code(file), `${file}: no extra <header>`).not.toMatch(/<header\b/);
  }
});
