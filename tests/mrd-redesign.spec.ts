import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  CASE_SHEET_PART_NAME,
  CASE_SHEET_WORDS,
  PART_STATE_TEXT,
  caseSheetParts,
  partSentence,
  type CaseSheetPart,
  type PartState,
} from "../src/app/(app)/mrd/_lib/case-sheet";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Medical records (Wave 6 T4): the Coding Worklist, Case Records and the
 * ICD-10 coding screen on the shared set, and UI-39 (the MRD lists).
 *
 *  - The redesign keeps every hook: one breadcrumb navigation (the header's),
 *    the "Code <name>, <UHID>" / "View ..." links, the figure labels, the
 *    rail's dt + dd rows, and uses the shared pieces (figure card, PatientCell,
 *    FilterChips, ui/rail-list) with no local copy left behind.
 *  - UI-39: each case-sheet part says its state in words with an icon (never a
 *    6px dot alone), a screen reader hears the full sentence, the diagnosis
 *    wraps to two lines with its tooltip, Case Records rows open the coded
 *    case read-only, and the secondary codes are listed, not counted.
 *
 * The pure and source checks need no server. The browser checks only sign in
 * and read pages.
 */

const REPO = path.resolve(__dirname, "..");
const MRD = "src/app/(app)/mrd";
const WORKLIST = `${MRD}/page.tsx`;
const RECORDS = `${MRD}/records/page.tsx`;
const CODING = `${MRD}/[encounterId]/page.tsx`;
const UI = `${MRD}/_lib/ui.tsx`;
const SUMMARY = "src/components/figure-card.tsx";

const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");
const EM_DASH = "—";
const PARTS: CaseSheetPart[] = ["note", "summary", "coded"];
const STATES: PartState[] = ["done", "missing", "na"];

/* ── UI-39: the case-sheet words (pure) ───────────────────────────────────── */

test.describe("UI-39: each case-sheet part says its state in words", () => {
  test("every part has its own words for each state, and they never repeat across states", () => {
    for (const part of PARTS) {
      const words = STATES.map((s) => CASE_SHEET_WORDS[part][s]);
      expect(new Set(words).size, `${part}: one wording per state`).toBe(3);
      for (const w of words) {
        expect(w.trim(), `${part}: no empty word`).not.toBe("");
        expect(w, `${part}: no em dash`).not.toContain(EM_DASH);
      }
    }
    // The words the review asked for (UI_REVIEW UI-39): "No summary", "Not coded".
    expect(CASE_SHEET_WORDS.summary.missing).toBe("No summary");
    expect(CASE_SHEET_WORDS.coded.missing).toBe("Not coded");
    // On file, a part is named as before ("Note", "Summary", "Coded").
    expect(PARTS.map((p) => CASE_SHEET_WORDS[p].done)).toEqual(["Note", "Summary", "Coded"]);
  });

  test("the states: a signed note and the coding always apply, a summary only to a stay", () => {
    const sheet = (o: Partial<Parameters<typeof caseSheetParts>[0]>) => ({
      signedNote: false,
      dischargeSummary: false,
      summaryApplicable: false,
      coded: false,
      complete: false,
      missing: [],
      ...o,
    });
    expect(caseSheetParts(sheet({}))).toEqual({ note: "missing", summary: "na", coded: "missing" });
    expect(caseSheetParts(sheet({ summaryApplicable: true }))).toEqual({ note: "missing", summary: "missing", coded: "missing" });
    expect(
      caseSheetParts(sheet({ signedNote: true, summaryApplicable: true, dischargeSummary: true, coded: true }))
    ).toEqual({ note: "done", summary: "done", coded: "done" });
    // A summary on file for an outpatient visit is still "not applicable" (it is not chased).
    expect(caseSheetParts(sheet({ dischargeSummary: true })).summary).toBe("na");
  });

  test("a screen reader hears each part's full name and its state", () => {
    expect(partSentence("summary", "na")).toBe("Discharge summary: not applicable to this episode");
    expect(partSentence("note", "missing")).toBe("Signed clinical note: still to be obtained");
    expect(partSentence("coded", "done")).toBe("ICD-10 coding: on file");
    for (const part of PARTS) {
      for (const s of STATES) expect(partSentence(part, s)).toBe(`${CASE_SHEET_PART_NAME[part]}: ${PART_STATE_TEXT[s]}`);
    }
  });
});

/* ── The redesign in the source (no server) ───────────────────────────────── */

test.describe("the MRD redesign uses the shared set and leaves no local copy", () => {
  test("no page breadcrumb, no StatStrip, the shared figure card on both lists", () => {
    for (const file of [WORKLIST, RECORDS, CODING]) {
      const src = read(file);
      expect(src, file).not.toContain("breadcrumb=");
      expect(src, file).not.toMatch(/\bStatStrip\b/);
      expect(src, file).not.toMatch(/<Stat\s/);
    }
    // The coding screen's way back, where its breadcrumb was: the programme's BackLink to the worklist.
    expect(read(CODING)).toContain('import { BackLink } from "@/components/back-link";');
    expect(read(CODING)).toMatch(/actions=\{<BackLink href="\/mrd">Back to Coding Worklist<\/BackLink>\}/);
    // The two lists link each other from the heading, as billing's and insurance's sibling lists do, each
    // with the menu's icon for the place (Files for Case Records, FileSearch for the Coding Worklist).
    expect(read(WORKLIST)).toMatch(
      /<Link href="\/mrd\/records" className=\{buttonVariants\(\{ variant: "secondary" \}\)\}>\s*<Files size=\{14\} strokeWidth=\{2\} aria-hidden \/>\s*Case Records\s*<\/Link>/
    );
    expect(read(RECORDS)).toMatch(
      /actions=\{\s*<Link href="\/mrd" className=\{buttonVariants\(\{ variant: "secondary" \}\)\}>\s*<FileSearch size=\{14\} strokeWidth=\{2\} aria-hidden \/>\s*Coding Worklist\s*<\/Link>\s*\}/
    );
    for (const file of [WORKLIST, RECORDS]) {
      const src = read(file);
      expect(src, file).toMatch(/<FigureCard\b[^>]*size="md"/);
      expect(src, file).toContain('from "@/components/figure-card"');
      expect(src, file).toContain("<PatientCell");
    }
    // MRD keeps no figure card of its own: the programme's one (Card, StatCell, FigureValue).
    expect(fs.existsSync(path.join(REPO, `${MRD}/_lib/summary.tsx`))).toBe(false);
    const summary = read(SUMMARY);
    for (const piece of ["<Card", "<StatCell", "<FigureValue"]) expect(summary, SUMMARY).toContain(piece);
  });

  test("the rail rows are ui/rail-list (WAVE-PLAN section 12); the chapter chips are ui/filter-chips", () => {
    const ui = read(UI);
    expect(ui, "no local RailRow or RailList").not.toMatch(/function Rail(Row|List)\b/);
    expect(ui).toContain('from "@/components/ui/rail-list"');
    const coding = read(CODING);
    expect(coding).toContain('from "@/components/ui/rail-list"');
    expect(coding).not.toMatch(/import \{[^}]*\bRail(Row|List)\b[^}]*\} from "\.\.\/_lib\/ui"/);
    const records = read(RECORDS);
    expect(records).toContain("<FilterChips");
    expect(records).toContain('label="ICD-10 chapters"');
    expect(records, "no hand-rolled rounded chip links").not.toMatch(/rounded-full border px-2\.5/);
  });

  test("UI-39 in the source: no 6px dot alone, icons and words, the diagnosis clamped to two lines", () => {
    const ui = read(UI);
    expect(ui, "no 6px status dot").not.toMatch(/h-(1\.5|\[6px\]) w-(1\.5|\[6px\])/);
    for (const icon of ["Check", "CircleDashed", "Minus"]) expect(ui).toMatch(new RegExp(`\\b${icon}\\b`));
    expect(ui).toContain('className="sr-only"');
    expect(read(WORKLIST)).toMatch(/line-clamp-2[^"]*" title=\{r\.diagnosis/);
    expect(read(RECORDS)).toContain("title={r.primary.title}");
    expect(read(RECORDS), "the secondaries are listed, not counted").not.toContain("`+${r.secondaries.length}`");
  });
});

/* ── The screens (read only) ──────────────────────────────────────────────── */

/** The text of each `.microlabel` in a summary card, in order. */
async function summaryLabels(page: Page, name: string): Promise<string[]> {
  return page
    .getByRole("region", { name })
    .locator(".microlabel")
    .evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
}

/** Every case-sheet part on the page: its part and state, the visible words, the spoken sentence, its icons. */
async function caseSheetMarks(page: Page) {
  return page.locator("[data-case-sheet-part]").evaluateAll((els) =>
    els.map((el) => ({
      part: el.getAttribute("data-case-sheet-part") ?? "",
      state: el.getAttribute("data-state") ?? "",
      words: el.querySelector(":scope > span[aria-hidden]")?.textContent?.trim() ?? "",
      spoken: el.querySelector(":scope > .sr-only")?.textContent?.trim() ?? "",
      title: el.getAttribute("title") ?? "",
      icons: el.querySelectorAll("svg[aria-hidden]").length,
    }))
  );
}

function expectMarks(marks: Awaited<ReturnType<typeof caseSheetMarks>>, where: string) {
  for (const [i, m] of marks.entries()) {
    const part = m.part as CaseSheetPart;
    const state = m.state as PartState;
    expect(PARTS, `${where} mark ${i + 1}: a known part`).toContain(part);
    expect(STATES, `${where} mark ${i + 1}: a known state`).toContain(state);
    expect(m.words, `${where} mark ${i + 1}: its words for the eye`).toBe(CASE_SHEET_WORDS[part][state]);
    expect(m.spoken, `${where} mark ${i + 1}: the sentence a screen reader hears`).toBe(partSentence(part, state));
    expect(m.title).toBe(m.spoken);
    expect(m.icons, `${where} mark ${i + 1}: one decorative icon`).toBe(1);
  }
}

test.describe("the MRD screens keep every hook (UI-39)", () => {
  test("Coding Worklist: one breadcrumb, the four figures, an identity cell, the case sheet in words", async ({ page }) => {
    await signInAs(page, "mrd");
    await page.goto("/mrd");
    await pageShown(page);
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    const noMaster = await page.getByRole("heading", { name: "No ICD-10 master loaded" }).count();
    test.skip(noMaster > 0, "no ICD-10 master in the current demo data");
    expect(await summaryLabels(page, "Coding summary")).toEqual(["To Code", "Incomplete Sheets", "Coded Records", "ICD-10 Master"]);

    const rows = page.locator('table[aria-label="Coding worklist"] tbody tr');
    const n = await rows.count();
    test.skip(n === 0, "nothing is waiting to be coded in the current demo data");
    const facts = await rows.evaluateAll((trs) =>
      trs.map((tr) => ({
        cells: tr.querySelectorAll("[data-patient-cell]").length,
        code: tr.querySelector('a[href^="/mrd/"]')?.getAttribute("aria-label") ?? "",
        href: tr.querySelector('a[href^="/mrd/"]')?.getAttribute("href") ?? "",
        diagnosis: tr.querySelector("[data-diagnosis]")?.className ?? "",
        coded: tr.querySelector('[data-case-sheet-part="coded"]')?.getAttribute("data-state") ?? "",
      }))
    );
    for (const [i, f] of facts.entries()) {
      expect(f.cells, `row ${i + 1}: one identity cell`).toBe(1);
      expect(f.code, `row ${i + 1}: the coder's link`).toMatch(/^Code .+, \S+$/);
      expect(f.href).toMatch(/^\/mrd\/\d+$/);
      expect(f.diagnosis, `row ${i + 1}: the diagnosis wraps to two lines`).toContain("line-clamp-2");
      expect(f.coded, `row ${i + 1}: a worklist row is not coded yet`).toBe("missing");
    }
    const marks = await caseSheetMarks(page);
    expect(marks).toHaveLength(n * 3);
    expectMarks(marks, "/mrd");
  });

  test("Case Records: one breadcrumb, the chapter chips, each row opens its coded case read-only", async ({ page }) => {
    await signInAs(page, "mrd");
    await page.goto("/mrd/records");
    await pageShown(page);
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    // Where the removed breadcrumb led: the heading's link to the Coding Worklist.
    await expect(page.getByRole("main").getByRole("link", { name: "Coding Worklist", exact: true })).toHaveAttribute("href", "/mrd");
    expect(await summaryLabels(page, "Case records summary")).toEqual(["Coded Records", "Incomplete Sheets", "Chapters Represented"]);

    const rows = page.locator('table[aria-label="Case records"] tbody tr');
    const n = await rows.count();
    test.skip(n === 0, "nothing has been coded in the current demo data");
    const chips = page.getByRole("navigation", { name: "ICD-10 chapters" });
    await expect(chips.getByRole("link", { name: /^All chapters/ })).toHaveAttribute("aria-current", "page");
    await expect(chips.locator('a[aria-current="page"]')).toHaveCount(1);

    const facts = await rows.evaluateAll((trs) =>
      trs.map((tr) => ({
        cells: tr.querySelectorAll("[data-patient-cell]").length,
        view: tr.querySelector('a[href^="/mrd/"]')?.getAttribute("aria-label") ?? "",
        href: tr.querySelector('a[href^="/mrd/"]')?.getAttribute("href") ?? "",
        coded: tr.querySelector('[data-case-sheet-part="coded"]')?.getAttribute("data-state") ?? "",
        secondaries: tr.querySelector("[data-secondary-codes]")?.querySelectorAll("li").length ?? 0,
        plus: /^\+\d+$/.test((tr.querySelectorAll("td")[3]?.textContent ?? "").trim()),
      }))
    );
    for (const [i, f] of facts.entries()) {
      expect(f.cells, `row ${i + 1}: one identity cell`).toBe(1);
      expect(f.view, `row ${i + 1}: the row opens its case`).toMatch(/^View .+, \S+$/);
      expect(f.href).toMatch(/^\/mrd\/\d+$/);
      expect(f.coded, `row ${i + 1}: a record on the register is coded`).toBe("done");
      expect(f.plus, `row ${i + 1}: secondaries listed, never "+N"`).toBe(false);
    }
    expectMarks(await caseSheetMarks(page), "/mrd/records");

    // A record opens its coded case, read-only: the codes it carries and no coding form.
    const first = facts[0];
    await page.goto(first.href);
    await pageShown(page);
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    // The way back the old breadcrumb gave: the heading's action, to the Coding Worklist.
    await expect(page.getByRole("main").getByRole("link", { name: "Back to Coding Worklist" })).toHaveAttribute("href", "/mrd");
    await expect(page.getByRole("heading", { name: "Assigned Codes" })).toBeVisible();
    await expect(page.locator('input[name="primaryCodeId"]')).toHaveCount(0);
    await expect(page.locator("[data-case-sheet-list] dt")).toHaveCount(3);
  });
});
