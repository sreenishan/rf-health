import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  BILL_PRINT_ROLES,
  CLINICAL_PRINT_ROLES,
  FOLLOW_UP_PHONE_ROLES,
  NAV_BY_ROLE,
  PATIENT_SEARCH_ROLES,
  canAccess,
  canSearchPatients,
  canSeeFollowUpPhones,
  type Role,
} from "../src/lib/access";

/**
 * Need-to-know, stage 1, as pure rules (owner decision D-10, option B, P0-16;
 * 19 and 21 Oct 2026): who searches patients from Ctrl+K, who prints a bill,
 * and who is shown phone numbers on the follow-up list. No page, no server, no
 * database: the role lists in src/lib/access.ts, and every link to a printed
 * bill in the source.
 */

const ROLES = Object.keys(NAV_BY_ROLE) as Role[];
const SRC = path.resolve(__dirname, "..", "src");

test("D-10: patient search answers the patient register's roles only", () => {
  expect([...PATIENT_SEARCH_ROLES].sort()).toEqual(["admin", "billing", "doctor", "front_desk"]);
  for (const role of ROLES) {
    expect(canSearchPatients(role), role).toBe((PATIENT_SEARCH_ROLES as readonly string[]).includes(role));
    // The same roles as open the patient register.
    expect(canSearchPatients(role), `${role}: searches exactly when it opens /patients`).toBe(canAccess(role, "/patients"));
  }
  for (const role of ["nurse", "lab", "radiology", "pharmacy", "insurance", "mrd"]) expect(canSearchPatients(role), role).toBe(false);
  expect(canSearchPatients(null)).toBe(false);
  expect(canSearchPatients(undefined)).toBe(false);
  expect(canSearchPatients("")).toBe(false);
});

test("D-10: a bill prints for billing, insurance and the administrator; a clinical document for every role but billing (stage 2)", () => {
  expect([...BILL_PRINT_ROLES].sort()).toEqual(["admin", "billing", "insurance"]);
  // Stage 2 (owner, 13 Nov 2026, hospital feedback round 1, 1.3): billing sees billing only; insurance keeps them for claims.
  // The refractionist (Specialty EMR Phase 3, owner approved) reads and prints them as a nurse does.
  expect([...CLINICAL_PRINT_ROLES].sort()).toEqual(["admin", "doctor", "front_desk", "insurance", "lab", "mrd", "nurse", "pharmacy", "radiology", "refractionist"]);
  for (const role of ROLES) {
    expect(canAccess(role, "/print/bill/42"), `${role} prints a bill`).toBe((BILL_PRINT_ROLES as readonly string[]).includes(role));
    for (const doc of ["/print/prescription/42", "/print/discharge-summary/42", "/print/lab-report/42", "/print/radiology-report/42"]) {
      // Not billing (stage 2), and not staff (owner decision, 30 Nov 2026: never a patient's document).
      expect(canAccess(role, doc), `${role} ${doc}`).toBe(role !== "billing" && role !== "staff");
    }
  }
  // Each of the four pages is guarded by requirePageAccess(), not only the sign-in.
  for (const dir of ["prescription/[encounterId]", "discharge-summary/[encounterId]", "lab-report/[labOrderId]", "radiology-report/[orderId]"]) {
    const page = fs.readFileSync(path.join(SRC, "app", "(print)", "print", ...dir.split("/"), "page.tsx"), "utf8");
    // The discharge summary keeps the login (feedback Step 3: its first print records who opened it); still the first statement.
    expect(page, dir).toMatch(/\{\s*(const user = )?await requirePageAccess\(\);/);
    expect(page, dir).not.toContain("requireSignedIn");
  }
  // The owner: the front desk does not print bills.
  expect(canAccess("front_desk", "/print/bill/42")).toBe(false);
  expect(canAccess("front_desk", "/print/bill/abc")).toBe(false);
});

/** Every source file under src/app with a link to a printed bill, relative to src/app. */
function billPrintLinks(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && /href[=:]\s*\{?`\/print\/bill\//.test(fs.readFileSync(p, "utf8"))) {
        out.push(path.relative(path.join(SRC, "app"), p).split(path.sep).join("/"));
      }
    }
  };
  walk(path.join(SRC, "app"));
  return out.sort();
}

test("D-10: a link to a bill is shown only where its role may print it", () => {
  // Screens only bill-printing roles open, and the patient record, which checks.
  const onlyBillPrinters: Record<string, string> = {
    "(app)/billing/history/page.tsx": "/billing/history",
    // A patient's Bills & Payments (hospital feedback round 1, 1.3).
    "(app)/billing/patient/[id]/page.tsx": "/billing/patient/5",
    "(app)/billing/[encounterId]/page.tsx": "/billing/5",
    "(app)/insurance/claims/page.tsx": "/insurance/claims",
    "(app)/insurance/claims/[encounterId]/page.tsx": "/insurance/claims/5",
    "(app)/insurance/[encounterId]/page.tsx": "/insurance/5",
  };
  expect(billPrintLinks(), "every file linking to /print/bill").toEqual(
    [...Object.keys(onlyBillPrinters), "(app)/patients/[id]/page.tsx"].sort()
  );
  for (const [file, screen] of Object.entries(onlyBillPrinters)) {
    for (const role of ROLES) {
      if (canAccess(role, screen)) expect(canAccess(role, "/print/bill/5"), `${role} opens ${file} and prints its bill`).toBe(true);
    }
  }
  // The record opens for every role: it lists a bill only where canAccess allows the print.
  const record = fs.readFileSync(path.join(SRC, "app", "(app)", "patients", "[id]", "page.tsx"), "utf8");
  expect(record).toContain('const printsBills = canAccess(me.role, "/print/bill/0");');
  expect(record).toMatch(/if \(e\.status === "billed" && printsBills\) \{\s*docs\.push\(\{\s*key: `bill-\$\{e\.id\}`/);
  // And the bill itself refuses any other role (the page guard, not only the sign-in).
  const bill = fs.readFileSync(path.join(SRC, "app", "(print)", "print", "bill", "[encounterId]", "page.tsx"), "utf8");
  expect(bill).toMatch(/\{\s*await requirePageAccess\(\);/);
  expect(bill).not.toContain("requireSignedIn");
});

test("D-10 (UI-36): phone numbers on the follow-up list for the front desk and the administrator only", () => {
  expect([...FOLLOW_UP_PHONE_ROLES].sort()).toEqual(["admin", "front_desk"]);
  for (const role of ROLES) expect(canSeeFollowUpPhones(role), role).toBe(role === "front_desk" || role === "admin");
  expect(canSeeFollowUpPhones(null)).toBe(false);
  // The doctor opens the list but is not shown them.
  expect(canAccess("doctor", "/follow-ups")).toBe(true);
  expect(canSeeFollowUpPhones("doctor")).toBe(false);
});
