/**
 * List-only, read-only: the patients on a database that the demo seed did not
 * create (on the public demo, the ones visitors registered since the last
 * reset). It prints how many there are and, for each, only the internal
 * record id, when it was created and how it was created. Never a name, UHID,
 * phone number, address or anything else that identifies a person.
 *
 *   npx tsx --env-file=.env.local scripts/visitor-patients.ts
 *   npx tsx --env-file=.env.prod.local scripts/visitor-patients.ts     PRODUCTION
 *
 * How a seeded patient is told apart: Register Patient (registerPatient, the
 * only place the application creates a patient) writes the patient's
 * registration consent in the same transaction. The demo seed writes one too
 * since the richer demo data (src/lib/seed/patient-details.ts), and every
 * seeded patient's mobile starts 90000 (the seed's fictional-number rule); a
 * database seeded before that has seeded patients with no consent. So a
 * patient with a registration consent row and a mobile outside 90000 was
 * registered through the screen, or by the test-data generator
 * (src/lib/seed/test-data.ts, run by the nightly reset and by
 * scripts/test-data.ts), which marks its patients' mobiles with 70000; those
 * are reported as such, without the number. Every other patient is the
 * seed's. (A visitor who types a 90000 mobile is counted as seeded: a
 * fictional number by the demo's own rule.)
 *
 * It prints which database it reads first (the project reference's last four
 * characters and the port, ./database-target.mjs), and a production run
 * refuses when a DATABASE_URL in the shell would win over .env.prod.local.
 * Everything runs in one BEGIN READ ONLY transaction, rolled back at the end;
 * nothing is written. The connection string is never printed.
 *
 * Exit codes: 0 listed; 3 the connection or a query failed; 4 could not start.
 */
import { Client } from "pg";
import { checkDatabaseTarget } from "./database-target.mjs";

/** The test-data generator's mobile marker (src/lib/seed/test-data.ts TEST_DATA_MARK_PHONE). */
const TEST_DATA_MARK = "70000";
/** The demo seed's patient mobiles (src/lib/seed/demo-data.ts: 90000 + UHID serial). */
const SEED_MARK = "90000";

type Row = { id: number; created_at: Date; source: "registration" | "test-data" };

function istDateTime(at: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(at);
}

async function main() {
  checkDatabaseTarget({ exitCode: 4 });
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log("DATABASE_URL is not set. Nothing listed.");
    process.exit(4);
  }
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const schema = (await client.query<{ s: string }>("select current_schema() as s")).rows[0]?.s ?? "(none)";
    const totals = (
      await client.query<{ total: number; seeded: number }>(
        `select count(*)::int as total,
                count(*) filter (where regexp_replace(p.phone, '\\D', '', 'g') like $1 or not exists (
                  select 1 from patient_consent c where c.patient_id = p.id and c.purpose = 'registration'
                ))::int as seeded
           from patient p`,
        [`${SEED_MARK}%`]
      )
    ).rows[0];
    const rows = (
      await client.query<Row>(
        `select p.id, p.created_at,
                case when regexp_replace(p.phone, '\\D', '', 'g') like $1 then 'test-data' else 'registration' end as source
           from patient p
          where exists (select 1 from patient_consent c where c.patient_id = p.id and c.purpose = 'registration')
            and regexp_replace(p.phone, '\\D', '', 'g') not like $2
          order by p.created_at, p.id`,
        [`${TEST_DATA_MARK}%`, `${SEED_MARK}%`]
      )
    ).rows;
    await client.query("ROLLBACK");

    console.log(`schema: ${schema}`);
    console.log(`Patients on record: ${totals.total}; created by the demo seed: ${totals.seeded}.`);
    const visitors = rows.filter((r) => r.source === "registration");
    const testData = rows.length - visitors.length;
    console.log(`Patients not created by the seed: ${rows.length} (registered on the screen: ${visitors.length}; test-data generator: ${testData}).`);
    for (const r of rows) {
      const how = r.source === "registration" ? "registered on the screen" : "test-data generator";
      console.log(`  id ${r.id}  created ${istDateTime(new Date(r.created_at))} IST  ${how}`);
    }
  } catch (e) {
    // The error's code only: a connection error's message can name the host, and
    // nothing here prints more of the database than its reference and port.
    const code = (e as { code?: unknown })?.code;
    console.log(`The listing failed (${typeof code === "string" ? code : e instanceof Error ? e.name : "error"}). Nothing listed.`);
    process.exitCode = 3;
  } finally {
    await client.end().catch(() => {});
  }
}

void main();
