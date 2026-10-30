import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Wave 6, track 3: the insurance desk's four screens on the shared design
 * system (presentation only), read from the source (no server, no browser):
 * /insurance, /insurance/[encounterId], /insurance/claims and
 * /insurance/claims/[encounterId].
 *
 * - No page breadcrumb (the app header's is the one). On the two record
 *   screens the way back to the worklist is the heading's action, offered
 *   only to a role that may open the worklist.
 * - The shared pieces in place of the insurance module's own copies
 *   (WAVE-PLAN section 12): the worklists' figures on the shared figure card
 *   (@/components/figure-card), the patient in one PatientCell (UI-06), the
 *   rails' label/value rows on RailList/RailRow, the settlement stacks on
 *   LedgerRow, the rail figure on StatValue, the captions on Label htmlFor
 *   (UI-34); insurance/_lib/ui.tsx keeps none of the replaced copies.
 * - Every hook the other specs read is kept: a fact's `.microlabel` and its
 *   value `div`, `tr[data-line-id]` on both bill tables, the tables' names,
 *   the Raise Claim panel, the bill links, GAP-201's billing link rule.
 *
 * The approved changes on these screens have their own specs: UI-52
 * (insurance-day-runs-rules, insurance-day-runs), D-17's claim line
 * (claim-outstanding-rules, insurance-screens), D-43's Submit Claim confirm
 * (claim-confirm-rules, insurance-screens).
 */

const REPO = path.resolve(__dirname, "..");
const WORKLIST = "src/app/(app)/insurance/page.tsx";
const PREAUTH = "src/app/(app)/insurance/[encounterId]/page.tsx";
const CLAIMS = "src/app/(app)/insurance/claims/page.tsx";
const CLAIM = "src/app/(app)/insurance/claims/[encounterId]/page.tsx";
const UI = "src/app/(app)/insurance/_lib/ui.tsx";
const SCREENS = [WORKLIST, PREAUTH, CLAIMS, CLAIM];

const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
/** The source without its comments (JSX comments first), for rules about what the screens draw. */
const code = (p: string) =>
  read(p)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

test("no page breadcrumb on any of the four screens", () => {
  for (const file of SCREENS) {
    const text = code(file);
    expect(text, `${file}: a page heading`).toMatch(/<PageHeader\b/);
    expect(text, `${file}: no breadcrumb prop`).not.toMatch(/\bbreadcrumb=/);
  }
});

test("the record screens' way back to their worklist is the heading's action, for a role that may open it", () => {
  // The programme's one way back (src/components/back-link.tsx), first in the heading's actions.
  for (const file of [PREAUTH, CLAIM]) {
    expect(code(file)).toContain('import { BackLink } from "@/components/back-link";');
  }
  expect(code(PREAUTH)).toMatch(
    /canAccess\(user\.role, "\/insurance"\) && <BackLink href="\/insurance">Back to Pre-Authorisation<\/BackLink>/
  );
  expect(code(CLAIM)).toMatch(
    /canAccess\(user\.role, "\/insurance\/claims"\) && <BackLink href="\/insurance\/claims">Back to Claims<\/BackLink>/
  );
  // The other heading actions as before: Open Billing only where billing may be opened (GAP-201),
  // otherwise the final bill's print once there is one; the claim screen's bill print.
  expect(code(PREAUTH)).toMatch(/canAccess\(user\.role, `\/billing\/\$\{encounterId\}`\) \? \(\s*<Link\s+href=\{`\/billing\/\$\{encounterId\}`\}/);
  expect(code(PREAUTH)).toMatch(/: enc\.status === STATUS_BILLED \? \(\s*<Link\s+href=\{`\/print\/bill\/\$\{encounterId\}`\}/);
  expect(code(CLAIM)).toMatch(/<Link\s+href=\{`\/print\/bill\/\$\{encounterId\}`\}/);
  expect(code(CLAIM)).toContain('{billNumber ? "Open Final Bill" : "Open Provisional Bill"}');
});

test("the insurance module keeps no copy of a shared piece", () => {
  const ui = code(UI);
  for (const copy of ["Figure", "FigureCard", "LedgerRow", "RailRow", "RailList", "Cap"]) {
    expect(ui, `${UI}: no ${copy}`).not.toMatch(new RegExp(`function ${copy}\\b`));
  }
  expect(ui, `${UI}: no figure grid of its own`).not.toMatch(/\bLAST_SPAN\b/);
  // What stays is the desk's own: its status pills, the two bars (decorative) and the read-only
  // facts, whose value takes the shared figure tones.
  expect(ui).toContain('import { FIGURE_TONE, type FigureTone } from "@/components/ui/stat";');
  // CoverageBar (its empty track and its bar) and RecoveryBar: every bar the module draws is aria-hidden.
  expect(ui.match(/<div aria-hidden className=\{cn\(BAR/g) ?? [], "both bars are decorative").toHaveLength(3);
  expect(ui.match(/className=\{cn\(BAR/g) ?? []).toHaveLength(3);
});

test("the screens take each piece from the shared set", () => {
  for (const file of [WORKLIST, CLAIMS]) {
    const text = code(file);
    expect(text, `${file}: the shared identity cell`).toContain('import { PatientCell } from "@/components/patient-cell";');
    expect(text, `${file}: the shared figure card`).toContain('import { FigureCard, type FigureCardItem } from "@/components/figure-card";');
    expect(text, `${file}: the figure card`).toMatch(/<FigureCard label="(Pre-authorisation|Recovery) position" figures=\{figures\} size="md" \/>/);
    expect(text, `${file}: no local Figure`).not.toMatch(/<Figure\b/);
    expect(text, `${file}: no StatStrip of local figures`).not.toMatch(/<StatStrip\b/);
  }
  for (const file of [PREAUTH, CLAIM]) {
    const text = code(file);
    expect(text).toContain('import { LedgerRow } from "@/components/ui/ledger-row";');
    expect(text).toContain('import { RailList, RailRow } from "@/components/ui/rail-list";');
    expect(text).toContain('import { Input, Label, Textarea } from "@/components/ui/field";');
    expect(text).toMatch(/import \{ FIGURE_SIZE, StatValue \} from "@\/components\/ui\/stat";/);
    expect(text, `${file}: no Cap`).not.toMatch(/<Cap\b/);
    expect(text, `${file}: the rail's figure`).toMatch(/<StatValue\s+label=/);
  }
});

test("every hook the other specs read is kept", () => {
  // A fact: its caption in a .microlabel, its value the next div (insurance-amounts, enter-guard).
  expect(code(UI)).toMatch(/<div className="microlabel">\{label\}<\/div>\s*<div/);
  // Both bill tables keep one row per posted line with its id (bill-reversal).
  // (A table that stacks its records on a phone also names each row's role: the shared stacked-table helper.)
  for (const file of [PREAUTH, CLAIM])
    expect(code(file), file).toMatch(/<TR key=\{l\.id\} data-line-id=\{l\.id\}( role="row" className=\{S\.row\})?>/);
  // The tables' names and the panels other specs look for (the two worklists also name their role, as a list
  // that stacks its records on a narrower card does: the shared stacked-table helper).
  expect(code(WORKLIST)).toMatch(/<Table (role="table" )?aria-label="Cashless stays"[ >]/);
  expect(code(CLAIMS)).toMatch(/<Table (role="table" )?aria-label="Cashless bills"[ >]/);
  expect(code(PREAUTH)).toMatch(/<Table (role="table" )?aria-label="Bill so far"[ >]/);
  expect(code(CLAIM)).toMatch(/<Table (role="table" )?aria-label="Final bill"[ >]/);
  expect(code(CLAIM)).toContain('<Panel title="Raise Claim" note={`against ${payer.name}`} bodyClassName="p-0">');
  // The worklists' row links: the record, the screen, the bill print (ui-feedback-dead-ends).
  expect(code(WORKLIST)).toContain("href={`/insurance/${r.encounterId}`}");
  expect(code(CLAIMS)).toContain("href={`/print/bill/${r.encounterId}`}");
  // The Enter guards stay first in the two outcome forms.
  expect(code(PREAUTH)).toMatch(/<form action=\{decidePreauth\}[^>]*>\s*<NoImplicitSubmit \/>\s*<SubmissionToken \/>/);
  expect(code(CLAIM)).toMatch(/<form action=\{recordClaimOutcome\}[^>]*>\s*<NoImplicitSubmit \/>\s*<SubmissionToken \/>/);
});

test("no em dash in what the screens say", () => {
  const dash = String.fromCharCode(0x2014);
  for (const file of [...SCREENS, UI]) expect(code(file).includes(dash), `${file}: no em dash outside comments`).toBe(false);
});
