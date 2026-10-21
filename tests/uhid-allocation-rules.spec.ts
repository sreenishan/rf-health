import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { PgDialect } from "drizzle-orm/pg-core";
import { SERIAL_DIGITS, formatUhid, uhidPrefix } from "../src/lib/numbering";
import {
  PATIENT_ID_SEQUENCE,
  REGISTRATION_TRIES,
  expectedSerialQuery,
  expectedUhid,
  isUhidClash,
  retryOnUhidClash,
} from "../src/lib/uhid-allocation";

/**
 * Register Patient's expected UHID (UI-19; D4-01, D4-02) and the action's
 * clash handling (D4-04 (a), (b)), checked without a browser or a database
 * (T2 of the 19 Oct UHID review, as far as it goes without a database):
 *
 *  - the preview is one statement, sent once, whatever the sequence's state;
 *  - it starts where `nextval` will (last_value + 1 once called, last_value
 *    before), never at serial 1 for an uncalled sequence;
 *  - it passes over a serial held as a UHID or as an id, as the action does;
 *  - the UHID it compares is built exactly as formatUhid builds it, a serial
 *    of six digits or more in full, with the year in India time (31 December
 *    18:30 UTC is already the new year);
 *  - the shown number is formatUhid of the serial the statement returns;
 *  - a registration that clashes on the patient's id or UHID is tried again
 *    (three tries in all), and nothing else is.
 *
 * What the statement returns for a given sequence and table (called,
 * uncalled, taken serials ahead) needs a database: uhid-preview.spec.ts
 * checks the shown number against the saved one on a fresh disposable clone
 * (uncalled sequence) and after one registration (called); uhid-clash.spec.ts
 * (T5, after tests/disposable/setup.ts t5-plant) with a serial whose id is
 * held ahead of the sequence, through the page and the action; and
 * `setup.ts uhid-plan` runs the statement and its plan at 10^4 and 10^5
 * patients, called, uncalled and with taken serials ahead (G-04's risk).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

/** 15 June 2026, 12:00 in India: an instant well inside 2026 IST. */
const MID_2026 = new Date("2026-06-15T06:30:00Z");

type Sent = { text: string; values: unknown[] };

/** A stand-in pg client: records every statement, answers each with `rows`. */
function standIn(rows: Record<string, unknown>[]) {
  const sent: Sent[] = [];
  const client = {
    query: async (q: { text: string } | string, values?: unknown[]) => {
      sent.push({ text: typeof q === "string" ? q : q.text, values: values ?? [] });
      return { rows, rowCount: rows.length, command: "SELECT", fields: [] };
    },
  };
  return { db: drizzle(client as never), sent };
}

/** The statement as Postgres receives it, whitespace folded. */
function compiled(at: Date): Sent {
  const q = new PgDialect().sqlToQuery(expectedSerialQuery(at));
  return { text: q.sql.replace(/\s+/g, " ").trim(), values: q.params };
}

/**
 * Postgres's lpad(string, length, fill): pads on the left to `length`, and
 * CUTS a longer string to its first `length` characters.
 */
function pgLpad(s: string, length: number, fill: string): string {
  return s.length >= length ? s.slice(0, length) : fill.repeat(length - s.length) + s;
}

/** What the statement compares a stored UHID with, for serial `n`. */
function sqlUhid(prefix: string, digits: number, n: number): string {
  const text = String(n);
  return prefix + pgLpad(text, Math.max(digits, text.length), "0");
}

test.describe("expected UHID (one statement)", () => {
  test("one statement, sent once; the number shown is formatUhid of the serial it returns", async () => {
    const { db, sent } = standIn([{ start: 103, serial: 103 }]);
    await expect(expectedUhid(db, MID_2026)).resolves.toBe(formatUhid(103, MID_2026));
    expect(sent).toHaveLength(1);
    expect(sent[0].text.replace(/\s+/g, " ")).toContain("with recursive walk(n)");
    expect(sent[0].values).toEqual([uhidPrefix(MID_2026), SERIAL_DIGITS]);
  });

  test("starts where nextval will: last_value + 1 once called, last_value before (never 1 for an uncalled sequence)", () => {
    const { text } = compiled(MID_2026);
    expect(PATIENT_ID_SEQUENCE).toBe("patient_id_seq");
    expect(text).toContain(
      'select case when is_called then last_value + 1 else last_value end from "patient_id_seq"'
    );
    // The old start read an uncalled sequence as 0 and walked from serial 1.
    expect(text).not.toContain("pg_sequence_last_value");
    expect(text).not.toMatch(/coalesce\(/i);
  });

  test("passes over a serial held as this year's UHID or as an id, one step at a time, and returns the first free one", () => {
    const { text } = compiled(MID_2026);
    expect(text).toContain("union all select n + 1 from walk where exists (");
    expect(text).toContain(`"patient"."uhid" = $1::text || lpad(n::text, greatest($2::int, length(n::text)), '0')`);
    expect(text).toContain(`or exists (select 1 from "patient" where "patient"."id" = n)`);
    expect(text).toContain("select min(n)::int as start, max(n)::int as serial from walk");
  });

  test("the UHID it compares is exactly formatUhid's, six digits and more in full", () => {
    const { values } = compiled(MID_2026);
    const [prefix, digits] = values as [string, number];
    expect(prefix).toBe("RFH/2026/");
    expect(digits).toBe(5);
    for (const n of [1, 9, 10, 42, 999, 1000, 9999, 10000, 99999, 100000, 100001, 123456, 999999, 1000000, 12345678]) {
      expect(sqlUhid(prefix, digits, n), `serial ${n}`).toBe(formatUhid(n, MID_2026));
    }
    // Why greatest(): a plain lpad to five cuts a six-digit serial.
    expect(prefix + pgLpad("123456", 5, "0")).toBe("RFH/2026/12345");
    expect(formatUhid(123456, MID_2026)).toBe("RFH/2026/123456");
  });

  test("a returned serial of six digits is shown in full", async () => {
    const { db } = standIn([{ start: 99999, serial: 100000 }]);
    await expect(expectedUhid(db, MID_2026)).resolves.toBe("RFH/2026/100000");
    const six = standIn([{ start: 123456, serial: 123456 }]);
    await expect(expectedUhid(six.db, MID_2026)).resolves.toBe("RFH/2026/123456");
  });

  test("the year is India's at that instant: 31 December 18:30 UTC is already 1 January", async () => {
    const lastMoment = new Date("2026-12-31T18:29:59.999Z");
    const newYear = new Date("2026-12-31T18:30:00.000Z");
    expect(compiled(lastMoment).values[0]).toBe("RFH/2026/");
    expect(compiled(newYear).values[0]).toBe("RFH/2027/");
    const before = standIn([{ start: 51, serial: 51 }]);
    await expect(expectedUhid(before.db, lastMoment)).resolves.toBe("RFH/2026/00051");
    const after = standIn([{ start: 51, serial: 51 }]);
    await expect(expectedUhid(after.db, newYear)).resolves.toBe("RFH/2027/00051");
    // The prefix sent is the one formatUhid uses for the same instant.
    expect(after.sent[0].values[0]).toBe(formatUhid(51, newYear).slice(0, -5));
  });

  test("no serial from the database is an error, never a made-up number", async () => {
    for (const rows of [[], [{ start: null, serial: null }], [{ start: 0, serial: 0 }], [{ serial: "x" }]]) {
      const { db } = standIn(rows);
      await expect(expectedUhid(db, MID_2026), JSON.stringify(rows)).rejects.toThrow(/returned no value/);
    }
  });
});

test.describe("registration clashes (D4-04 (a), (b))", () => {
  const pgError = (code: string, constraint?: string) => Object.assign(new Error("db error"), { code, constraint });
  /** As drizzle throws it: the Postgres error as the cause. */
  const wrapped = (cause: Error) => Object.assign(new Error("Failed query"), { cause });

  test("a clash is a duplicate of the patient's id or UHID, on either schema's constraint names", () => {
    for (const name of ["patient_pkey", "patient_uhid_unique", "patient_uhid_key"]) {
      expect(isUhidClash(pgError("23505", name)), name).toBe(true);
      expect(isUhidClash(wrapped(pgError("23505", name))), `${name} as the cause`).toBe(true);
    }
    for (const [code, name] of [
      ["23505", "form_submission_pkey"],
      ["23505", "patient_consent_pkey"],
      ["23505", "app_user_username_unique"],
      ["23505", "patient_pkey_old"],
      ["23505", undefined],
      ["40P01", "patient_pkey"],
      ["23503", "patient_uhid_unique"],
    ] as const) {
      expect(isUhidClash(pgError(code, name)), `${code} ${name}`).toBe(false);
    }
    expect(isUhidClash(null)).toBe(false);
    expect(isUhidClash(new Error("boom"))).toBe(false);
  });

  test("tried again on a clash, three tries in all; the last clash, or anything else, is thrown", async () => {
    expect(REGISTRATION_TRIES).toBe(3);

    let calls = 0;
    const clashTwice = async () => {
      calls += 1;
      if (calls < 3) throw wrapped(pgError("23505", "patient_pkey"));
      return 42;
    };
    await expect(retryOnUhidClash(clashTwice)).resolves.toBe(42);
    expect(calls).toBe(3);

    calls = 0;
    const alwaysClash = async () => {
      calls += 1;
      throw wrapped(pgError("23505", "patient_uhid_unique"));
    };
    await expect(retryOnUhidClash(alwaysClash)).rejects.toThrow("Failed query");
    expect(calls).toBe(3);

    calls = 0;
    const otherError = async () => {
      calls += 1;
      throw pgError("23505", "form_submission_pkey");
    };
    await expect(retryOnUhidClash(otherError)).rejects.toThrow("db error");
    expect(calls).toBe(1);

    // "Already recorded" (the form's token was claimed) is never retried.
    calls = 0;
    class AlreadySubmitted extends Error {}
    const replay = async () => {
      calls += 1;
      throw new AlreadySubmitted("Already recorded");
    };
    await expect(retryOnUhidClash(replay)).rejects.toBeInstanceOf(AlreadySubmitted);
    expect(calls).toBe(1);
  });
});

test.describe("where it is used", () => {
  test("Register Patient reads the number in one statement, beside the duplicate match, with no per-serial loop", () => {
    const page = read("src/app/(app)/patients/new/page.tsx");
    expect(page).toMatch(/await Promise\.all\(\[\s*expectedUhid\(db, new Date\(\)\),/);
    expect(page).not.toMatch(/while\s*\(/);
    expect(page).not.toContain("pg_sequence_last_value");
    expect(page).toContain("Expected next number");
  });

  test("registerPatient checks the id as well as the UHID in one query, and retries a clash", () => {
    const action = read("src/app/actions/patients.ts");
    expect(action).toContain(".where(or(eq(patient.uhid, formatUhid(serial, now)), eq(patient.id, serial)))");
    expect(action).toContain("sentOnce(registeredBefore, () => retryOnUhidClash(() => db.transaction(");
  });
});
