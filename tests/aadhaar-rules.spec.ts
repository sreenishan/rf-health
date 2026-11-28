import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as schema from "../src/lib/db/schema";
import {
  AADHAAR_MESSAGES,
  aadhaarLast4,
  aadhaarProblem,
  groupAadhaar,
  maskAadhaar,
  normalizeAadhaar,
  verhoeffCheckDigit,
  verhoeffValid,
} from "../src/lib/aadhaar";
import { aadhaarHmac, openAadhaar, readAadhaarKey, sealAadhaar } from "../src/lib/aadhaar-crypto";
import { ACTION_ROLES, ADMIN_REFUSED, canAct } from "../src/lib/action-roles";

/**
 * The Aadhaar number's rules (owner decisions, 24 Nov 2026), without a
 * server: validation (12 digits, first 2 to 9, Verhoeff), normalisation,
 * sealing (AES-256-GCM round trip, HMAC stable and keyed, last four), the
 * refusal when the key is missing or malformed, that no column holds the
 * number in clear, migration 0031's RLS and REVOKEs, and that only the
 * administrator may reveal it. Every number here is generated (a random
 * valid number per run), never a real-looking fixed one, and every key is a
 * random test key: the configured key is never read.
 */

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

/** A random valid number: first digit 2-9, ten random digits, the Verhoeff check digit. */
function validAadhaar(): string {
  const first = String(2 + Math.floor(Math.random() * 8));
  let body = first;
  for (let i = 0; i < 10; i++) body += String(Math.floor(Math.random() * 10));
  return body + verhoeffCheckDigit(body);
}

const testKeyEnv = () => ({ AADHAAR_ENCRYPTION_KEY: randomBytes(32).toString("base64") });

test("Verhoeff: the published examples, and every single-digit change and adjacent swap is caught", () => {
  // Published Verhoeff examples: 236 -> check digit 3; 12345 -> 1; 142857 -> 0.
  expect(verhoeffCheckDigit("236")).toBe("3");
  expect(verhoeffValid("2363")).toBe(true);
  expect(verhoeffCheckDigit("12345")).toBe("1");
  expect(verhoeffValid("123451")).toBe(true);
  expect(verhoeffCheckDigit("142857")).toBe("0");
  expect(verhoeffValid("2364")).toBe(false);
  for (let run = 0; run < 50; run++) {
    const n = validAadhaar();
    expect(verhoeffValid(n), n).toBe(true);
    for (let i = 0; i < 12; i++) {
      const d = Number(n[i]);
      const changed = n.slice(0, i) + String((d + 1 + Math.floor(Math.random() * 9)) % 10) + n.slice(i + 1);
      expect(verhoeffValid(changed), `${n} with digit ${i} changed`).toBe(false);
      if (i < 11 && n[i] !== n[i + 1]) {
        const swapped = n.slice(0, i) + n[i + 1] + n[i] + n.slice(i + 2);
        expect(verhoeffValid(swapped), `${n} with digits ${i},${i + 1} swapped`).toBe(false);
      }
    }
  }
});

test("validation: 12 digits, first 2 to 9, check digit correct; spaces and hyphens allowed; anything else refused", () => {
  const n = validAadhaar();
  const grouped = `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
  expect(aadhaarProblem(n)).toBeNull();
  expect(aadhaarProblem(grouped)).toBeNull();
  expect(aadhaarProblem(`${n.slice(0, 4)}-${n.slice(4, 8)}-${n.slice(8)}`)).toBeNull();
  expect(aadhaarProblem(`  ${grouped}  `)).toBeNull();
  expect(normalizeAadhaar(` ${n.slice(0, 4)} - ${n.slice(4, 8)}\t${n.slice(8)} `)).toBe(n);

  expect(aadhaarProblem("")).toBe("required");
  expect(aadhaarProblem("   ")).toBe("required");
  expect(aadhaarProblem(n.slice(0, 11))).toBe("invalid");
  expect(aadhaarProblem(n + "1")).toBe("invalid");
  expect(aadhaarProblem(n.slice(0, 11) + "x")).toBe("invalid");
  expect(aadhaarProblem(`${n.slice(0, 4)}.${n.slice(4, 8)}.${n.slice(8)}`)).toBe("invalid");
  expect(aadhaarProblem(`+${n}`)).toBe("invalid");
  // First digit 0 or 1: refused even with a correct check digit.
  for (const lead of ["0", "1"]) {
    const body = lead + n.slice(1, 11);
    expect(aadhaarProblem(body + verhoeffCheckDigit(body)), `starting ${lead}`).toBe("invalid");
  }
  // A wrong check digit.
  const wrong = n.slice(0, 11) + String((Number(n[11]) + 1) % 10);
  expect(aadhaarProblem(wrong)).toBe("invalid");

  // The messages the forms show (the contract the browser specs read).
  expect(AADHAAR_MESSAGES.invalid).toContain("Enter a valid 12-digit Aadhaar number");
  expect(AADHAAR_MESSAGES.required).toContain("Aadhaar number is required");
  expect(AADHAAR_MESSAGES.duplicate).toBe("A patient with this Aadhaar number is already registered");
  expect(AADHAAR_MESSAGES.key).toContain("Aadhaar can't be saved until the encryption key is configured");
});

test("masking: XXXX XXXX and the last four digits; the full grouping only for the reveal", () => {
  const n = validAadhaar();
  expect(aadhaarLast4(n)).toBe(n.slice(8));
  expect(maskAadhaar(aadhaarLast4(n))).toBe(`XXXX XXXX ${n.slice(8)}`);
  expect(groupAadhaar(n)).toBe(`${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`);
});

test("sealing: AES-256-GCM round trip, random IV, bound to the patient, tamper-evident; HMAC stable and keyed", () => {
  const key = readAadhaarKey(testKeyEnv())!;
  expect(key).not.toBeNull();
  const n = validAadhaar();
  const a = sealAadhaar(n, 41, key);
  const b = sealAadhaar(n, 41, key);

  // Shapes the migration's CHECKs hold.
  expect(a.aadhaarCiphertext).toMatch(/^[A-Za-z0-9+/]{16}$/);
  expect(a.aadhaarIv).toMatch(/^[A-Za-z0-9+/]{16}$/);
  expect(a.aadhaarTag).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  expect(a.aadhaarHmac).toMatch(/^[0-9a-f]{64}$/);
  expect(a.aadhaarLast4).toBe(n.slice(8));
  expect(a.keyVersion).toBe(1);
  // Nothing stored holds the digits.
  for (const v of [a.aadhaarCiphertext, a.aadhaarIv, a.aadhaarTag, a.aadhaarHmac]) expect(v).not.toContain(n);

  expect(openAadhaar(a, 41, key)).toBe(n);
  // A fresh IV every time, so the same number never seals the same way; the digest is the same.
  expect(b.aadhaarIv).not.toBe(a.aadhaarIv);
  expect(b.aadhaarCiphertext).not.toBe(a.aadhaarCiphertext);
  expect(b.aadhaarHmac).toBe(a.aadhaarHmac);
  expect(aadhaarHmac(n, key)).toBe(a.aadhaarHmac);
  expect(aadhaarHmac(validAadhaar(), key)).not.toBe(a.aadhaarHmac);

  // Another patient's row, another key, another key version, or altered bytes: it does not open.
  expect(openAadhaar(a, 42, key)).toBeNull();
  const other = readAadhaarKey(testKeyEnv())!;
  expect(openAadhaar(a, 41, other)).toBeNull();
  expect(aadhaarHmac(n, other)).not.toBe(a.aadhaarHmac);
  expect(openAadhaar({ ...a, keyVersion: 2 }, 41, key)).toBeNull();
  const flipped = Buffer.from(a.aadhaarCiphertext, "base64");
  flipped[0] ^= 1;
  expect(openAadhaar({ ...a, aadhaarCiphertext: flipped.toString("base64") }, 41, key)).toBeNull();
  expect(openAadhaar({ ...a, aadhaarHmac: b.aadhaarHmac.replace(/^./, (c) => (c === "0" ? "1" : "0")) }, 41, key)).toBeNull();
  // The HMAC subkey is derived (HKDF), not the encryption key itself.
  expect(key.mac.equals(key.enc)).toBe(false);
});

test("the key: missing or malformed is refused (no key, nothing sealed); standard and URL-safe base64 accepted", () => {
  expect(readAadhaarKey({})).toBeNull();
  expect(readAadhaarKey({ AADHAAR_ENCRYPTION_KEY: "" })).toBeNull();
  expect(readAadhaarKey({ AADHAAR_ENCRYPTION_KEY: "   " })).toBeNull();
  expect(readAadhaarKey({ AADHAAR_ENCRYPTION_KEY: randomBytes(16).toString("base64") })).toBeNull();
  expect(readAadhaarKey({ AADHAAR_ENCRYPTION_KEY: randomBytes(33).toString("base64") })).toBeNull();
  expect(readAadhaarKey({ AADHAAR_ENCRYPTION_KEY: "not base64 at all!!" + "A".repeat(30) })).toBeNull();
  expect(readAadhaarKey({ AADHAAR_ENCRYPTION_KEY: randomBytes(32).toString("hex") })).toBeNull();
  const raw = randomBytes(32);
  const std = readAadhaarKey({ AADHAAR_ENCRYPTION_KEY: raw.toString("base64") })!;
  const url = readAadhaarKey({ AADHAAR_ENCRYPTION_KEY: raw.toString("base64url") })!;
  expect(std.enc.equals(raw)).toBe(true);
  expect(url.enc.equals(raw)).toBe(true);
  expect(() => sealAadhaar("12345", 1, std)).toThrow();

  // Both actions refuse with the key message when it is missing, before writing anything, and
  // never fall back to storing the number in clear.
  const actions = read("src/app/actions/patients.ts");
  expect(actions.match(/if \(!key\) return (?:await )?refuseAadhaar\("key"\);/g)?.length, "registerPatient and updatePatient").toBe(2);
  const reveal = read("src/app/actions/aadhaar.ts");
  expect(reveal).toContain("Aadhaar can't be shown until the encryption key is configured.");
});

test("no column holds the number in clear; patient keeps its shape; the side table is in WIPE_ORDER before patient", () => {
  const tables = Object.values(schema).filter(
    (t): t is typeof schema.patient => !!t && typeof t === "object" && Symbol.for("drizzle:IsDrizzleTable") in t
  );
  expect(tables.length).toBeGreaterThan(50);
  const aadhaarColumns: string[] = [];
  for (const t of tables) {
    for (const c of Object.values(getTableColumns(t))) {
      if (/aadhaar|aadhar|uid_?no|national_id/i.test(c.name)) aadhaarColumns.push(`${getTableName(t)}.${c.name}`);
    }
  }
  expect(aadhaarColumns.sort()).toEqual(
    [
      "patient_identity.aadhaar_ciphertext",
      "patient_identity.aadhaar_hmac",
      "patient_identity.aadhaar_iv",
      "patient_identity.aadhaar_last4",
      "patient_identity.aadhaar_tag",
    ].sort()
  );
  expect(Object.keys(getTableColumns(schema.patient)).sort()).toEqual(
    ["address", "age", "allergies", "bloodGroup", "createdAt", "id", "name", "phone", "sex", "uhid"].sort()
  );

  const boot = read("src/lib/db/bootstrap.ts");
  const block = boot.slice(boot.indexOf("export const WIPE_ORDER = ["), boot.indexOf("] as const;"));
  const at = (t: string) => block.indexOf(`s.${t},`);
  expect(at("patientIdentity")).toBeGreaterThan(-1);
  expect(at("patientIdentity")).toBeLessThan(at("patient"));
  expect(at("patientIdentity")).toBeLessThan(at("appUser"));
});

test("migration 0031: additive, IF NOT EXISTS, RLS on and the API roles revoked, CHECKs as the header says; a rollback", () => {
  const sql = read("drizzle/0031_patient_identity.sql");
  const body = sql.split("\n").filter((l) => !l.startsWith("--")).join("\n");
  expect(body).toMatch(/^CREATE TABLE IF NOT EXISTS "patient_identity" \(/m);
  expect(body).toContain('ALTER TABLE "patient_identity" ENABLE ROW LEVEL SECURITY;');
  expect(body).toContain('REVOKE ALL ON TABLE "patient_identity" FROM anon, authenticated;');
  expect(body).toContain('REVOKE ALL ON SEQUENCE "patient_identity_id_seq" FROM anon, authenticated;');
  expect(body).not.toMatch(/\bGRANT\b|DISABLE ROW LEVEL|\bDROP\b|ALTER TABLE "patient"|^\s*(UPDATE|DELETE|INSERT)\b/im);
  // Only the one table: nothing else is created or changed.
  expect(body.match(/CREATE TABLE/g)?.length).toBe(1);
  expect(body.match(/^ALTER TABLE/gm)?.length).toBe(1);
  for (const c of [
    "patient_identity_patient_id_unique",
    "patient_identity_aadhaar_hmac_unique",
    "patient_identity_ciphertext_check",
    "patient_identity_iv_check",
    "patient_identity_tag_check",
    "patient_identity_key_version_check",
    "patient_identity_last4_check",
    "patient_identity_hmac_check",
    "patient_identity_updated_check",
  ]) {
    expect(body, c).toContain(`CONSTRAINT "${c}"`);
    expect(sql.split("\n").filter((l) => l.startsWith("--")).join("\n"), `${c} in the header`).toContain(c);
  }
  expect(body.match(/\bCHECK\s*\(/g)?.length).toBe(7);
  for (const fk of body.match(/CONSTRAINT "(\w+_fk)"/g) ?? []) expect(fk.length - 14).toBeLessThan(63);
  expect(body).toContain('"aadhaar_last4" ~ \'^[0-9]{4}$\'');

  const down = read("drizzle/rollback/0031_patient_identity.down.sql");
  expect(down).toContain('DROP TABLE IF EXISTS "patient_identity";');
  expect(down.split("\n").filter((l) => !l.startsWith("--") && l.trim()).length).toBe(1);

  const journal = JSON.parse(read("drizzle/meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  // 0031 was the last entry until the medication administration record (MAR, 0032) followed it:
  // it stays right after 0030, dated after it, and every later entry is dated after it.
  const tags = journal.entries.map((e) => e.tag);
  const at = tags.indexOf("0031_patient_identity");
  expect(at, "0031_patient_identity is in the journal").toBeGreaterThan(0);
  expect(journal.entries[at].idx).toBe(31);
  expect(tags[at - 1]).toMatch(/^0030_/);
  expect(journal.entries[at].when).toBeGreaterThan(journal.entries[at - 1].when);
  expect(tags[at + 1], "MAR (0032) follows it").toBe("0032_medication_administration");
  for (const later of journal.entries.slice(at + 1)) expect(later.when, later.tag).toBeGreaterThan(journal.entries[at].when);
});

test("the full number: the administrator alone may reveal it, and no other role", () => {
  expect(ACTION_ROLES.revealAadhaar).toEqual(["admin"]);
  expect(ADMIN_REFUSED.has("revealAadhaar")).toBe(false);
  for (const role of ["front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist"]) {
    expect(canAct(role, "revealAadhaar"), role).toBe(false);
  }
  expect(canAct("admin", "revealAadhaar")).toBe(true);
  const reveal = read("src/app/actions/aadhaar.ts");
  // The role check first; every reveal audited, without the number.
  expect(reveal).toMatch(/export async function revealAadhaar\([^)]*\)[^{]*\{\s*const user = await authorize\(\["admin"\]\);/);
  expect(reveal).toContain('summary: "Aadhaar viewed"');
  expect(reveal).toContain("changes: []");
});

test("the number never travels: not in a redirect, the draft cookie, a flash, a log or an audit row", () => {
  const actions = read("src/app/actions/patients.ts");
  // Refusals carry a code (and the holder's patient id), never the typed value.
  expect(actions).toContain("redirect(formWith({ aadhaar: code, holder }));");
  expect(actions).toContain("redirect(withParams(back, { aadhaar: code, holder }));");
  expect(actions).not.toMatch(/(flash|redirect|console\.\w+)\([^)]*aadhaar(Typed|\.normalized)/);
  // The draft cookie has no Aadhaar field.
  expect(read("src/lib/registration-draft.ts")).not.toMatch(/aadhaar/i);
  // Audit rows about Aadhaar: no changes listed, so neither the number nor its last four.
  const audits = actions.match(/entity: AADHAAR_ENTITY,[\s\S]*?changes: \[\],/g) ?? [];
  expect(audits.length).toBe(3);
  // The forms never put a value back in the box.
  for (const f of ["src/app/(app)/patients/new/page.tsx", "src/app/(app)/patients/[id]/edit/page.tsx"]) {
    const page = read(f);
    const input = page.slice(page.indexOf('name="aadhaar"'), page.indexOf("/>", page.indexOf('name="aadhaar"')));
    expect(input, f).not.toMatch(/defaultValue|value=/);
    expect(input, f).toContain('autoComplete="off"');
    expect(input, f).toContain('inputMode="numeric"');
    expect(input, f).toContain('placeholder="XXXX XXXX XXXX"');
  }
  // Read and written in two places only, so it is in no search, list, export or print.
  const users: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && /\bpatientIdentity\b/.test(read(p))) users.push(p);
    }
  };
  walk("src");
  expect(users.sort()).toEqual(
    ["src/app/actions/patients.ts", "src/lib/db/bootstrap.ts", "src/lib/db/schema.ts", "src/lib/patient-identity.ts"].sort()
  );
});
