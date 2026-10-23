import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * The patient record's Wave 2 redesign, checked without a browser (the
 * source itself): the area copies it replaced are gone for good, only the
 * record names the patient as an h1 (UI-25), and the shared banner carries no
 * blur and one sticky offset (UI-35). The screens are driven in
 * patient-record-redesign.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (...parts: string[]) => fs.readFileSync(path.join(REPO, ...parts), "utf8");

const RECORD_FILE = path.join("src", "app", "(app)", "patients", "[id]", "page.tsx");
const RECORD = read(RECORD_FILE);
const HEADER = read("src", "components", "patient-header.tsx");
const QUICK_VIEW = read("src", "components", "patient-quick-view.tsx");

/** Every .tsx file under a folder, as repo-relative paths. */
function tsxUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (abs: string) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const full = path.join(abs, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".tsx")) out.push(path.relative(REPO, full));
    }
  };
  walk(path.join(REPO, dir));
  return out;
}

test("the record's rail and tabs are the shared pieces, not local copies (WAVE-PLAN 12)", () => {
  expect(RECORD, "no local RailRow").not.toMatch(/function RailRow\b/);
  expect(RECORD).toMatch(/from "@\/components\/ui\/rail-list"/);
  expect(RECORD).toMatch(/from "@\/components\/ui\/tab-nav"/);
  // The tab strip's nav is TabNav's own, with the screen's name and test hook.
  expect(RECORD).not.toMatch(/<nav\b/);
  expect(RECORD).toMatch(/label="Patient record"/);
  expect(RECORD).toMatch(/data-record-tabs/);
});

test("the record draws no page breadcrumb of its own", () => {
  // The old trail: a Patients link, a slash, then the UHID, above the banner.
  expect(RECORD).not.toMatch(/<span className="mx-1\.5">\/<\/span>/);
  expect(RECORD).not.toMatch(/href="\/patients"/);
});

test("UI-25: only the patient record names the patient as an h1", () => {
  expect(HEADER, "the banner's default heading stays h2").toMatch(/nameAs: Name = "h2"/);
  const callers = tsxUnder(path.join("src", "app")).filter((f) => /\bnameAs=/.test(fs.readFileSync(path.join(REPO, f), "utf8")));
  expect(callers).toEqual([RECORD_FILE]);
  expect(RECORD).toMatch(/<PatientHeader[^>]*\bnameAs="h1"/);
});

test("UI-35: the banner has no blur and no see-through ground, and pins at one offset", () => {
  expect(HEADER).not.toMatch(/backdrop-blur/);
  expect(HEADER).not.toMatch(/\bbg-(white|surface)\/\d+/);
  const offsets = new Set(HEADER.match(/\btop-\[\d+px\]/g) ?? []);
  expect([...offsets], "one sticky offset, the app header's height").toEqual(["top-[61px]"]);
});

test("the quick view's loading lines are the shared Skeleton", () => {
  expect(QUICK_VIEW).toMatch(/from "@\/components\/ui\/skeleton"/);
  expect(QUICK_VIEW, "no hand-made skeleton line left").not.toMatch(/\bbg-skeleton\b/);
});

test("D-50 (UI-49): one primary Book OPD Visit, in the banner; every other one is secondary", () => {
  // The primary link is built once and placed once: in the banner's actions.
  expect(RECORD).toMatch(/const bookOpd = canBook \? \(\s*<Link href=\{`\/patients\/\$\{p\.id\}\/book-opd`\} className=\{buttonVariants\(\{ size: "md" \}\)\}>/);
  expect(RECORD.match(/\{bookOpd\}/g) ?? [], "the banner's actions only").toHaveLength(1);
  expect(RECORD, "no empty state or Right Now line takes the primary").not.toMatch(/action=\{bookOpd\}|bookOpd=\{bookOpd\}/);
  // Right Now and the empty states take the secondary one.
  expect(RECORD).toMatch(/const emptyAction = canBook \? \(\s*<Link href=\{`\/patients\/\$\{p\.id\}\/book-opd`\} className=\{buttonVariants\(\{ variant: "secondary" \}\)\}>/);
  expect(RECORD).toMatch(/bookAction=\{emptyAction\}/);
});

test("D-50 (UI-49): the record's and the quick view's buttons read in Title Case", () => {
  for (const label of ["Open Follow-up List", "Open OT List", "See Visits", "Open Bill", "Ward Record", '"Open Consultation" : "View Visit"']) {
    expect(RECORD, label).toContain(label);
  }
  for (const old of [/>\s*Open follow-up list\s*</, /\bOpen OT list\b/, />\s*See visits\s*</, /\bOpen bill\b/, />\s*Ward record\s*</]) {
    expect(RECORD, String(old)).not.toMatch(old);
  }
  expect(QUICK_VIEW).toMatch(/>\s*Open Full Record\s*</);
});
