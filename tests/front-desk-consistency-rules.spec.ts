import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Wave 2 (front desk and the patient record): one pattern per thing across the
 * wave's eleven screens, checked without a browser (the source itself). The
 * four tracks built the screens in parallel; the integration made these one:
 *
 *  One notice  The held-back and refusal warnings (the booking screens'
 *         refusals and "already has an open visit today", the likely duplicate
 *         registration, My Account's password alert) are one shared piece,
 *         ui/notice.tsx, promoted from the booking screens' local copy.
 *  One way back  The page breadcrumbs are gone and the app header's names
 *         the section without a link, so every detail screen that lost one
 *         says the way back in its page header, the same way: a secondary
 *         "Back to …" button with a left arrow, the shared BackLink (Wave 3's
 *         @/components/back-link, adopted once both waves were in; D20). The
 *         edit form keeps its own
 *         Cancel; the patient record is the hub (the menu's Patients).
 *  Page header actions  One size, md, as on the released Appointments.
 *  One primary per action  A screen's page header (or the patient banner)
 *         holds the action's primary button; an empty state that repeats it
 *         offers the secondary one (D-50, UI-49: "two Book OPD Visit
 *         buttons").
 *  One chip size, one toolbar Clear Filters  The booking screens' specialty
 *         chips have the shared FilterChips' size; the worklist toolbars share
 *         one Clear Filters.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const APP = "src/app/(app)";
// Patient appointments were retired (feedback Step 2, 17 Nov 2026): the Calendar's event screens took their place
// in the front desk's menu, and the shared scheduling pieces moved to src/components.
const CALENDAR_EVENT = `${APP}/calendar/[id]/page.tsx`;
const ADD_EVENT = `${APP}/calendar/new/page.tsx`;
const BOOK_OPD = `${APP}/patients/[id]/book-opd/page.tsx`;
const SCHEDULING_UI = "src/components/scheduling-ui.tsx";
const REGISTER = `${APP}/patients/new/page.tsx`;
const REGISTER_LIST = `${APP}/patients/page.tsx`;
const RECORD = `${APP}/patients/[id]/page.tsx`;
const EDIT = `${APP}/patients/[id]/edit/page.tsx`;
const FOLLOW_UPS = `${APP}/follow-ups/page.tsx`;
const FOLLOW_UP = `${APP}/follow-ups/[id]/page.tsx`;
const OPD = `${APP}/opd/page.tsx`;
const ACCOUNT = `${APP}/account/page.tsx`;

/**
 * The `<PageHeader …/>` element that holds `label`, or "". A one-line header closes on its own line;
 * a multi-line one on a line of its own (`/>`), since the elements inside it close inline.
 */
function inPageHeader(src: string, label: string): string {
  const headers = src.match(/<PageHeader\b(?:[^\n]*\/>|[\s\S]*?\n[ \t]*\/>)/g) ?? [];
  return headers.find((h) => h.includes(label)) ?? "";
}

test("one Notice: the booking refusals, the duplicate registration and the password alert share ui/notice", () => {
  const shared = read("src/components/ui/notice.tsx");
  expect(shared).toMatch(/export function Notice\b/);
  expect(shared, "server-compatible").not.toMatch(/^\s*["']use client["']/);
  expect(read(SCHEDULING_UI), "no local copy left in scheduling-ui").not.toMatch(/function Notice\b/);
  for (const file of [CALENDAR_EVENT, BOOK_OPD, REGISTER, ACCOUNT]) {
    const src = read(file);
    expect(src, `${file} imports the shared Notice`).toContain('import { Notice } from "@/components/ui/notice";');
    // The hand-made warn callout with a 32px icon tile is gone.
    expect(src, `${file}: no hand-made icon tile`).not.toMatch(/h-\[32px\] w-\[32px\][^"]*border-warn-border/);
  }
  // The hooks the specs read stay on the notices.
  expect(read(REGISTER)).toMatch(/<Notice\s+tone="warn"\s+role="alert"/);
  expect(read(ACCOUNT)).toMatch(/<Notice\s+tone="warn"\s+role="alert"\s+data-password-change-required/);
});

test("one way back: every detail screen that lost its page breadcrumb says it in the page header, the same way", () => {
  const backs: [string, string, string][] = [
    [ADD_EVENT, "Back to Calendar", 'href="/calendar"'],
    [BOOK_OPD, "Back to Patient Record", "href={`/patients/${p.id}`}"],
    [FOLLOW_UP, "Back to Follow-ups", 'href="/follow-ups"'],
    [REGISTER, "Back to Patients", 'href="/patients"'],
  ];
  for (const [file, label, href] of backs) {
    const src = read(file);
    expect(src, `${file}: no page breadcrumb`).not.toMatch(/breadcrumb=/);
    const header = inPageHeader(src, label);
    expect(header, `${file}: ${label} in the page header`).not.toBe("");
    expect(header, `${file}: to ${href}`).toContain(href);
    // The shared BackLink (Wave 3, D20): the secondary md button with the 14px left arrow.
    expect(header, `${file}: the shared BackLink`).toContain(`<BackLink ${href}>${label}</BackLink>`);
    expect(src, `${file}: no hand-built back arrow`).not.toContain("<ArrowLeft");
  }
  // The edit form's way back is its Cancel; no page breadcrumb there either.
  const edit = read(EDIT);
  expect(edit).not.toMatch(/breadcrumb=/);
  expect(edit).toMatch(/<Link href=\{`\/patients\/\$\{p\.id\}`\} className=\{buttonVariants\(\{ variant: "secondary" \}\)\}>\s*Cancel/);
});

test("page header actions are one size, md, across the wave", () => {
  for (const file of [CALENDAR_EVENT, ADD_EVENT, BOOK_OPD, FOLLOW_UP, REGISTER, REGISTER_LIST, OPD]) {
    const src = read(file);
    expect(src, `${file}: no large page-header button`).not.toMatch(/buttonVariants\(\{[^}]*size: "lg"[^}]*\}\)/);
  }
  // The patient record's banner actions too.
  expect(read(RECORD)).not.toMatch(/buttonVariants\(\{[^}]*size: "lg"[^}]*\}\)/);
});

test("one primary per action: an empty state that repeats the page's action offers the secondary one", () => {
  // /patients: Register Patient is primary in the page header only.
  const list = read(REGISTER_LIST);
  expect(list).toMatch(/const registerAction = canRegister \? \(\s*<Link href="\/patients\/new" className=\{buttonVariants\(\{ size: "md" \}\)\}>/);
  expect(list).toMatch(/<Link href="\/patients\/new" className=\{buttonVariants\(\{ variant: "secondary" \}\)\}>/);
  expect(list.match(/\bregisterAction\b/g) ?? [], "built once, placed once: the page header").toHaveLength(2);
  expect(list).toContain("actions={registerAction}");
  // /opd: the empty state's Register Patient is secondary; the header's is the primary.
  const opd = read(OPD);
  expect(opd.match(/\bregisterAction\b/g) ?? [], "built once, placed once: the page header").toHaveLength(2);
  expect(opd).toContain("actions={registerAction}");
  expect(opd).toMatch(/<Link href="\/patients\/new" className=\{buttonVariants\(\{ variant: "secondary", size: "md" \}\)\}>/);
  // The record: the banner's Book OPD Visit is the one primary (patient-record-rules checks it in detail).
  expect(read(RECORD).match(/\{bookOpd\}/g) ?? []).toHaveLength(1);
});

test("one chip size, one toolbar Clear Filters", () => {
  // The fade names its properties: transition-colors would also fade the focus ring's outline-color.
  const size =
    /inline-flex h-\[30px\] items-center gap-\[6px\] whitespace-nowrap rounded-full border px-\[11px\] text-label motion-safe:transition-\[color,background-color,border-color\] pointer-coarse:h-\[36px\]/;
  expect(read("src/components/ui/filter-chips.tsx")).toMatch(size);
  // ChoiceChips: the same size, kept inside its card (max-w-full); on a phone a long specialty wraps,
  // so the touch height is a 36px minimum there and the fixed 36px applies from sm up (#30).
  expect(read(SCHEDULING_UI), "ChoiceChips, class for class").toContain(
    "inline-flex h-[30px] max-w-full items-center gap-[6px] whitespace-nowrap rounded-full border px-[11px] text-label motion-safe:transition-[color,background-color,border-color] sm:pointer-coarse:h-[36px]"
  );
  expect(read(SCHEDULING_UI), "ChoiceChips on a phone").toContain(
    "max-sm:h-auto max-sm:min-h-[30px] max-sm:whitespace-normal max-sm:py-[4px] max-sm:pointer-coarse:min-h-[36px]"
  );
  for (const file of ["src/components/ui/filter-chips.tsx", "src/components/ui/tab-nav.tsx", SCHEDULING_UI]) {
    expect(read(file), `${file}: no outline-color fade on focus`).not.toContain("motion-safe:transition-colors");
  }
  // The toolbars of /patients and /follow-ups share one Clear Filters (UI-50 target, X icon).
  for (const file of [REGISTER_LIST, FOLLOW_UPS]) {
    expect(read(file), file).toContain('import { ClearFiltersLink } from "@/components/clear-filters-link";');
  }
  expect(read("src/components/clear-filters-link.tsx")).toContain("pointer-coarse:min-h-[40px]");
});
