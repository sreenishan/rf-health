import { getTableName, sql, type SQL } from "drizzle-orm";
import { patient } from "./db/schema";
import { isUniqueViolation } from "./db/errors";
import { SERIAL_DIGITS, formatUhid, uhidPrefix } from "./numbering";

/**
 * How a UHID is allocated, shared by Register Patient's "Expected next number"
 * and `registerPatient` (UI-19; D4-01, D4-02 and D4-04 (a), (b)).
 *
 * The serial is the patient id, drawn from the table's own sequence with
 * `nextval` inside the registering transaction. A serial is passed over when a
 * row already holds it, as its id or as this year's UHID (a row written
 * outside the sequence: a seed, an import, a restore). The UHID is
 * `formatUhid(serial, registration time)`.
 *
 * Pure: no database import. The page hands its `db` in as the executor, so a
 * spec can check the statement without a database.
 */

/** The patient id sequence (serial `patient.id`; a disposable clone names its own the same way). */
export const PATIENT_ID_SEQUENCE = `${getTableName(patient)}_id_seq`;

/**
 * One statement, so one round trip in every state: the serial `nextval` will
 * hand out next, passing over taken serials as `registerPatient` does.
 *
 * - The start is the sequence's next value, read from the sequence itself:
 *   `last_value + 1` once it has been called, `last_value` before that (a
 *   restore or a disposable clone leaves it uncalled at max(id) + 1, which
 *   `pg_sequence_last_value` reports as NULL).
 * - From there it steps one serial at a time while the serial is taken, each
 *   step two unique-index probes (UHID, id), all inside the database: one step
 *   when nothing is ahead of the sequence, which is the steady state.
 * - The UHID compared is built exactly as `formatUhid` builds it: the prefix
 *   (`uhidPrefix`, with the year in India time, computed here, not by the
 *   database) and the serial padded to at least SERIAL_DIGITS digits, never
 *   cut (lpad to the longer of the two lengths).
 *
 * Returns `start` (the sequence's next value) and `serial` (the first free one).
 */
export function expectedSerialQuery(registeredAt: Date): SQL {
  const prefix = uhidPrefix(registeredAt);
  return sql`
    with recursive walk(n) as (
      select case when is_called then last_value + 1 else last_value end
      from ${sql.identifier(PATIENT_ID_SEQUENCE)}
      union all
      select n + 1 from walk
      where exists (
          select 1 from ${patient}
          where ${patient.uhid} = ${prefix}::text || lpad(n::text, greatest(${SERIAL_DIGITS}::int, length(n::text)), '0')
        )
        or exists (select 1 from ${patient} where ${patient.id} = n)
    )
    select min(n)::int as start, max(n)::int as serial from walk
  `;
}

/** Runs a statement and gives back its rows: the app's `db`, or a stand-in in a spec. */
export type SqlExecutor = {
  execute(query: SQL): PromiseLike<{ rows: Record<string, unknown>[] }>;
};

/**
 * The UHID `registerPatient` will most likely allocate for a registration at
 * `registeredAt`, read without taking it (one statement). Another counter
 * saving first can still take it, which is why the page calls it the
 * expected number, not a reserved one.
 */
export async function expectedUhid(exec: SqlExecutor, registeredAt: Date): Promise<string> {
  const { rows } = await exec.execute(expectedSerialQuery(registeredAt));
  const serial = Number(rows[0]?.serial);
  if (!Number.isSafeInteger(serial) || serial < 1) throw new Error("patient id sequence returned no value");
  return formatUhid(serial, registeredAt);
}

/**
 * The registration's insert was refused as a duplicate of the patient's
 * primary key or its UHID (SQLSTATE 23505 on patient_pkey, or on
 * patient_uhid_unique; a copied schema names that one patient_uhid_key): its
 * serial was taken by a row written outside the sequence at the same moment.
 */
export function isUhidClash(e: unknown): boolean {
  if (!isUniqueViolation(e)) return false;
  const err = e as { constraint?: string; cause?: { constraint?: string } } | null;
  const constraint = err?.constraint ?? err?.cause?.constraint ?? "";
  return /^patient_(pkey$|uhid_)/.test(constraint);
}

/** A registration is tried this many times when its serial clashes: once, then twice again. */
export const REGISTRATION_TRIES = 3;

/**
 * Run the registration's transaction; when it rolls back on a UHID clash
 * (`isUhidClash`), run it again, up to REGISTRATION_TRIES in all. Each try
 * draws a new serial, and its rollback released the form's one-time token, so
 * the next try claims it again. Anything else, or the last clash, is thrown.
 */
export async function retryOnUhidClash<T>(work: () => Promise<T>, tries = REGISTRATION_TRIES): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (e) {
      if (attempt >= tries || !isUhidClash(e)) throw e;
    }
  }
}
