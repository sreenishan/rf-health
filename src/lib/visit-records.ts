import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { RECORD_KINDS, type RecordKind } from "@/lib/visit-closure";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The database or a transaction: anything that can run a statement. */
type Reader = Pick<Tx, "execute">;

/**
 * What is recorded on each of these visits (RECORD_KINDS, by table), in one
 * statement. A visit with nothing recorded is absent from the map.
 *
 * The queues read it to offer only the closures that would be accepted;
 * closeVisit reads it inside its transaction, after taking the visit's row
 * lock, so its Entered in Error check sees every record committed before the
 * close (a writer adding one later waits on that lock, then finds the visit
 * closed).
 */
export async function recordedOnVisits(ids: number[], reader: Reader = db): Promise<Map<number, RecordKind[]>> {
  const out = new Map<number, RecordKind[]>();
  const unique = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (unique.length === 0) return out;

  const list = sql.join(
    unique.map((id) => sql`${id}`),
    sql`, `
  );
  // Every table in RECORD_KINDS has an encounter_id; the kind names are this
  // module's own constants, never input.
  const parts = (Object.keys(RECORD_KINDS) as RecordKind[]).map(
    (kind) =>
      sql`select distinct encounter_id, ${sql.raw(`'${kind}'`)} as kind from ${sql.identifier(kind)} where encounter_id in (${list})`
  );
  const result = await reader.execute(sql.join(parts, sql` union all `));

  for (const row of result.rows as { encounter_id: number | string; kind: RecordKind }[]) {
    const id = Number(row.encounter_id);
    const kinds = out.get(id) ?? [];
    kinds.push(row.kind);
    out.set(id, kinds);
  }
  return out;
}
