/**
 * States no screen can produce, written straight into a DISPOSABLE schema for
 * the one spec that needs each, and read-only checks to run after it. Also
 * G-04's query-plan check, in a throwaway schema that is rolled back.
 *
 * Never against public or production: every command but uhid-plan needs
 * MIG_SCHEMA=mig_<name> (the disposable clone the test server serves), works
 * inside one transaction with `SET LOCAL search_path` (never a session SET
 * through the pooler), and refuses a connection that is not the dev database,
 * a schema without its own patient id sequence, or a state it did not expect.
 * The connection string comes from the env file and is never printed.
 *
 *   MIG_SCHEMA=mig_<name> npx tsx --env-file=<.env.local> tests/disposable/setup.ts <command>
 *
 *   t5-plant              T5 (d4-uhid.md; D4-04 (a), (b)). Writes one record at
 *                         the id `nextval` hands out next, carrying the previous
 *                         year's UHID for that serial (T5_PLANTED). Run it
 *                         IMMEDIATELY before tests/uhid-clash.spec.ts, with
 *                         nothing registering in between.
 *   t5-check              Read-only, after that spec: the record registered
 *                         there took the next serial, with its consent, and the
 *                         planted record is unchanged.
 *   ended-advised         CR-D1 (D-06 option A). Writes one OPD visit advised for
 *                         admission whose visit has ended (ended_at set, as a
 *                         final bill sets it), for a new record
 *                         (ENDED_ADVISED_PLANTED), and reserves a vacant bed for
 *                         it. Run it before tests/admit-ended-visit.spec.ts.
 *                         Refuses while a T5 plant is still ahead of the
 *                         sequence (it would take that serial).
 *   ended-advised-check   Read-only, after that spec: the visit is still advised
 *                         and OPD, no stay or bed occupancy was opened for it,
 *                         and its bed is still reserved for it.
 *   uhid-plan             G-04's risk check ("check the query plan at 10^4-10^5
 *                         patients"). Needs no MIG_SCHEMA: creates the throwaway
 *                         schema mig_plan_check, fills a copy of patient with
 *                         10^4 then 10^5 rows, runs EXPLAIN (ANALYZE, BUFFERS) on
 *                         Register Patient's expected-number statement with the
 *                         sequence called, uncalled, and with taken serials
 *                         ahead, then ROLLS EVERYTHING BACK. Exit 1 if a probe
 *                         scans the table or a serial is not the expected one.
 *   uhid-plan --print-sql The statement it explains, then exit (no database).
 *
 * Every record written carries a realistic name (CONVENTIONS: never invent
 * "Test Patient"); none is clinical beyond the visit's status.
 */
import { Client } from "pg";
import { PgDialect } from "drizzle-orm/pg-core";
import { expectedSerialQuery } from "../../src/lib/uhid-allocation";
import { formatUhid, istYear, uhidPrefix } from "../../src/lib/numbering";
import { ENDED_ADVISED_PLANTED, T5_PLANTED, type Planted } from "./planted";

/** rf-health-dev's project ref ends so (the same guard as scripts/test-data.ts). */
const DEV_REF_SUFFIX = "bczt";
const PLAN_SCHEMA = "mig_plan_check";
const HOUR = 60 * 60 * 1000;

class Refused extends Error {}
function refuse(why: string): never {
  throw new Refused(why);
}

let failures = 0;
function check(label: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
}

/** A SQL string literal (the values quoted here are this script's own constants). */
function literal(v: string): string {
  return v.includes("\\") ? `E'${v.replace(/\\/g, "\\\\").replace(/'/g, "''")}'` : `'${v.replace(/'/g, "''")}'`;
}

/** Register Patient's expected-number statement as the page sends it, with its values written in. */
function expectedSerialSql(at: Date): string {
  const q = new PgDialect().sqlToQuery(expectedSerialQuery(at));
  return q.sql.replace(/\$(\d+)/g, (_, i: string) => {
    const v = q.params[Number(i) - 1];
    if (typeof v === "number") return String(v);
    if (typeof v === "string") return literal(v);
    return refuse(`unexpected parameter ${i}: ${typeof v}`);
  });
}

function disposableSchema(): string {
  const s = process.env.MIG_SCHEMA ?? "";
  if (!/^mig_[a-z0-9_]+$/.test(s)) refuse("MIG_SCHEMA must name the disposable schema (mig_<name>)");
  if (s === PLAN_SCHEMA) refuse(`${PLAN_SCHEMA} is uhid-plan's own throwaway schema`);
  return s;
}

async function connect(): Promise<Client> {
  const raw = process.env.DATABASE_URL;
  if (!raw) return refuse("DATABASE_URL is not set: pass --env-file=<.env.local>");
  const ref = new URL(raw).username.split(".")[1] ?? "";
  if (!ref.endsWith(DEV_REF_SUFFIX)) refuse(`the connection is not the dev database (ref ...${ref.slice(-4)})`);
  const c = new Client({ connectionString: raw, ssl: { rejectUnauthorized: false } });
  await c.connect();
  return c;
}

type Row = Record<string, unknown>;

/** `work` inside one transaction whose search_path is `schema` alone (SET LOCAL: it ends with the transaction). */
async function inSchema<T>(c: Client, schema: string, mode: "READ WRITE" | "READ ONLY", work: () => Promise<T>): Promise<T> {
  await c.query(`BEGIN ${mode}`);
  try {
    await c.query(`SET LOCAL search_path = ${schema}`);
    await c.query(`SET LOCAL statement_timeout = '60s'`);
    const table = (await c.query<{ t: string | null }>(`select to_regclass('${schema}.patient')::text as t`)).rows[0]?.t;
    if (!table) refuse(`schema ${schema} has no patient table: create the disposable clone first`);
    const out = await work();
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  }
}

async function rows<T extends Row>(c: Client, text: string, values: unknown[] = []): Promise<T[]> {
  return (await c.query<T>(text, values)).rows;
}

/** The schema's own patient id sequence, and the value `nextval` hands out next (read without taking it). */
async function nextSerial(c: Client, schema: string): Promise<{ seq: string; next: number }> {
  const seq = (await rows<{ s: string | null }>(c, `select pg_get_serial_sequence('patient', 'id') as s`))[0]?.s ?? "";
  // A clone whose id still drew on public's sequence would advance the real one.
  if (!seq.startsWith(`${schema}.`)) refuse(`patient.id in ${schema} does not own a sequence of its own (${seq || "none"})`);
  const next = Number(
    (await rows<{ n: string }>(c, `select (case when is_called then last_value + 1 else last_value end)::text as n from ${seq}`))[0]?.n
  );
  if (!Number.isSafeInteger(next) || next < 1) refuse("the patient id sequence returned no value");
  return { seq, next };
}

const insertPatient = (c: Client, id: number, uhid: string, p: Planted, createdAt: Date) =>
  c.query(
    `insert into patient (id, uhid, name, age, sex, phone, address, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, uhid, p.name, p.age, p.sex, p.phone, p.address, createdAt]
  );

/* ── T5 ─────────────────────────────────────────────────────────────────── */

async function t5Plant(c: Client, schema: string) {
  const now = new Date();
  // 12 December of the previous year, 10:30 in India: a record registered then.
  const lastYear = new Date(Date.UTC(istYear(now) - 1, 11, 12, 5, 0));
  await inSchema(c, schema, "READ WRITE", async () => {
    const { next } = await nextSerial(c, schema);
    const atNext = (await rows<{ id: number; phone: string }>(c, `select id, phone from patient where id = $1`, [next]))[0];
    if (atNext?.phone === T5_PLANTED.phone) {
      console.log(`already planted at id ${next}, still ahead of the sequence; Register Patient should show ${formatUhid(next + 1, now)}`);
      return;
    }
    if (atNext) refuse(`id ${next} is already held by another record: the sequence is behind the table`);
    const uhid = formatUhid(next, lastYear);
    const held = await rows(c, `select id from patient where uhid = any($1::text[])`, [[uhid, formatUhid(next, now)]]);
    if (held.length) refuse(`${uhid} or this year's UHID for serial ${next} is already held`);
    const after = await rows(c, `select id from patient where id = $1 or uhid = $2`, [next + 1, formatUhid(next + 1, now)]);
    if (after.length) refuse(`serial ${next + 1} is held too: the spec expects it free`);

    await insertPatient(c, next, uhid, T5_PLANTED, lastYear);
    if ((await nextSerial(c, schema)).next !== next) refuse("the sequence moved while planting");
    console.log(`planted id ${next} with ${uhid} (another year's UHID for its own serial); the sequence still hands out ${next}`);
    console.log(`Register Patient should now show ${formatUhid(next + 1, now)}. Run tests/uhid-clash.spec.ts next.`);
  });
}

async function t5Check(c: Client, schema: string) {
  await inSchema(c, schema, "READ ONLY", async () => {
    const planted = (
      await rows<{ id: number; uhid: string; created_at: Date }>(
        c,
        `select id, uhid, created_at from patient where phone = $1 order by id desc limit 1`,
        [T5_PLANTED.phone]
      )
    )[0];
    if (!planted) return refuse("no T5 record in this schema: run t5-plant, then the spec");
    const p = planted.id;
    check(`the planted record (id ${p}) keeps another year's UHID for its serial`, planted.uhid === formatUhid(p, planted.created_at) && istYear(planted.created_at) < istYear(new Date()), planted.uhid);
    const next = (
      await rows<{ id: number; uhid: string; created_at: Date; consents: number }>(
        c,
        `select p.id, p.uhid, p.created_at,
                (select count(*)::int from patient_consent pc where pc.patient_id = p.id) as consents
           from patient p where p.id = $1`,
        [p + 1]
      )
    )[0];
    check(`a record registered at id ${p + 1}, the serial after the planted one`, !!next);
    if (next) {
      check("its UHID is its own serial, in its own year", next.uhid === formatUhid(p + 1, next.created_at), next.uhid);
      check("its consent was saved with it", next.consents === 1, `${next.consents} consent rows`);
    }
    const { seq } = await nextSerial(c, schema);
    const s = (await rows<{ last_value: string; is_called: boolean }>(c, `select last_value::text, is_called from ${seq}`))[0];
    check(`the sequence handed out ${p + 1}`, !!s && s.is_called && Number(s.last_value) >= p + 1, s ? `last_value ${s.last_value}, called ${s.is_called}` : "");
  });
}

/* ── CR-D1 ──────────────────────────────────────────────────────────────── */

type EndedVisit = { id: number; status: string; type: string; ended_at: Date | null };

async function endedVisit(c: Client): Promise<EndedVisit | undefined> {
  return (
    await rows<EndedVisit>(
      c,
      `select e.id, e.status, e.type, e.ended_at
         from encounter e join patient p on p.id = e.patient_id
        where p.phone = $1
        order by e.id desc limit 1`,
      [ENDED_ADVISED_PLANTED.phone]
    )
  )[0];
}

async function endedAdvisedPlant(c: Client, schema: string) {
  const now = new Date();
  await inSchema(c, schema, "READ WRITE", async () => {
    const existing = await endedVisit(c);
    if (existing) {
      const stays = await rows(c, `select id from admission where encounter_id = $1`, [existing.id]);
      if (existing.status === "admission_advised" && existing.ended_at && !stays.length) {
        console.log(`already planted: visit ${existing.id}, advised and ended; nothing written`);
        return;
      }
      refuse(`a planted visit (${existing.id}) is already here, now ${existing.status}: use a fresh clone`);
    }

    // A serial held ahead of the sequence is the T5 plant: taking it here would spoil T5.
    const { seq, next } = await nextSerial(c, schema);
    const held = await rows(c, `select id from patient where id = $1 or uhid = $2`, [next, formatUhid(next, now)]);
    if (held.length) refuse(`serial ${next} is held ahead of the sequence (the T5 plant?): run tests/uhid-clash.spec.ts first`);
    const id = Number((await rows<{ n: string }>(c, `select nextval($1::regclass)::text as n`, [seq]))[0]?.n);
    if (id !== next) refuse(`nextval gave ${id}, expected ${next}`);

    const doctor = (
      await rows<{ id: number; department: string }>(
        c,
        `select c.id, c.department from consultant c
           join specialty s on lower(s.name) = lower(c.department)
          where s.active order by c.id limit 1`
      )
    )[0];
    if (!doctor) return refuse("no consultant in an active specialty");
    const beds = await rows<{ id: number; bed_number: string; ward: string }>(
      c,
      `select b.id, b.bed_number, w.name as ward from bed b join ward w on w.id = b.ward_id
        where b.status = 'vacant'
          and not exists (select 1 from bed_occupancy o where o.bed_id = b.id and o.to_ts is null)
        order by b.id limit 2
        for update of b`
    );
    if (beds.length < 2) refuse("the spec needs two vacant beds: one held for the visit, one to try");

    const registered = new Date(now.getTime() - 4 * HOUR);
    await insertPatient(c, id, formatUhid(id, registered), ENDED_ADVISED_PLANTED, registered);
    const visit = (
      await rows<{ id: number }>(
        c,
        `insert into encounter (patient_id, type, department, consultant_id, started_at, ended_at, status)
         values ($1, 'opd', $2, $3, $4, $5, 'admission_advised') returning id`,
        [id, doctor.department, doctor.id, new Date(now.getTime() - 3 * HOUR), new Date(now.getTime() - HOUR)]
      )
    )[0];
    const cash = (await rows<{ id: number }>(c, `select id from payer where type = 'cash' order by id limit 1`))[0];
    if (cash) await c.query(`insert into encounter_payer (encounter_id, payer_id) values ($1, $2)`, [visit.id, cash.id]);
    const reserved = await c.query(
      `update bed set status = 'reserved', reserved_encounter_id = $1, status_note = null, status_since = $2
        where id = $3 and status = 'vacant'`,
      [visit.id, now, beds[0].id]
    );
    if (reserved.rowCount !== 1) refuse(`bed ${beds[0].id} is no longer vacant`);

    console.log(`planted visit ${visit.id} (${doctor.department}) for patient ${id}: admission advised, ended 1 h ago`);
    console.log(`reserved for it: ${beds[0].ward} · ${beds[0].bed_number} (bed ${beds[0].id}). Run tests/admit-ended-visit.spec.ts next.`);
  });
}

async function endedAdvisedCheck(c: Client, schema: string) {
  await inSchema(c, schema, "READ ONLY", async () => {
    const v = await endedVisit(c);
    if (!v) return refuse("no CR-D1 visit in this schema: run ended-advised, then the spec");
    check(`visit ${v.id} is still advised, OPD and ended`, v.status === "admission_advised" && v.type === "opd" && v.ended_at != null, `${v.status} / ${v.type}`);
    const stays = Number((await rows<{ n: string }>(c, `select count(*)::text as n from admission where encounter_id = $1`, [v.id]))[0]?.n);
    check("no stay was opened for it", stays === 0, `${stays} admission rows`);
    const occupancies = Number(
      (
        await rows<{ n: string }>(
          c,
          `select count(*)::text as n from bed_occupancy o join admission a on a.id = o.admission_id where a.encounter_id = $1`,
          [v.id]
        )
      )[0]?.n
    );
    check("no bed was occupied for it", occupancies === 0, `${occupancies} bed_occupancy rows`);
    const held = await rows<{ id: number; status: string }>(c, `select id, status from bed where reserved_encounter_id = $1`, [v.id]);
    check("its bed is still reserved for it", held.length === 1 && held[0].status === "reserved", held.map((b) => `bed ${b.id} ${b.status}`).join(", "));
  });
}

/* ── G-04: the expected-number statement's plan at 10^4 and 10^5 patients ── */

const NAMES = [
  "Lakshmi Narayanan",
  "Meenakshi Sundaram",
  "Arulmozhi Selvan",
  "Kavitha Ramalingam",
  "Senthil Kumar Palani",
  "Jayalakshmi Mohan",
  "Murugesan Thangavel",
  "Revathi Annamalai",
];

/** One scan node of a plan: "Index Only Scan using patient_pkey on patient p" is {kind, index, on}. */
type Scan = { kind: string; index: string | null; on: string };
type Plan = { start: number; serial: number; ms: number; scans: Scan[]; lines: string[] };

const showScan = (s: Scan) => (s.index ? `${s.kind} using ${s.index} on ${s.on}` : `${s.kind} on ${s.on}`);

async function explain(c: Client, at: Date): Promise<Plan> {
  const text = expectedSerialSql(at);
  const got = (await rows<{ start: number; serial: number }>(c, text))[0];
  const lines = (await rows<{ "QUERY PLAN": string }>(c, `explain (analyze, buffers) ${text}`)).map((r) => r["QUERY PLAN"]);
  const scans = lines
    .map((l) => l.match(/(Seq Scan|Index Only Scan|Index Scan|Bitmap Heap Scan)(?: using (\S+))? on (\S+)|(Bitmap Index Scan) on (\S+)/))
    .filter((m): m is RegExpMatchArray => !!m)
    // A bitmap index scan names its index after "on"; its heap scan names the table.
    .map((m) => (m[4] ? { kind: m[4], index: m[5], on: "patient" } : { kind: m[1], index: m[2] ?? null, on: m[3] }));
  const ms = Number(lines.map((l) => l.match(/Execution Time: ([\d.]+) ms/)?.[1]).find(Boolean) ?? NaN);
  return { start: Number(got?.start), serial: Number(got?.serial), ms, scans, lines };
}

async function uhidPlan(c: Client) {
  const now = new Date();
  const prefix = uhidPrefix(now);
  const lastYear = new Date(Date.UTC(istYear(now) - 1, 5, 15));
  await c.query("BEGIN READ WRITE");
  try {
    await c.query(`SET LOCAL statement_timeout = '300s'`);
    if ((await rows(c, `select 1 from pg_namespace where nspname = $1`, [PLAN_SCHEMA])).length) {
      refuse(`schema ${PLAN_SCHEMA} already exists: not touching it`);
    }
    await c.query(`CREATE SCHEMA ${PLAN_SCHEMA}`);
    await c.query(`SET LOCAL search_path = ${PLAN_SCHEMA}`);
    // The real table's columns, unique UHID and primary key; no data, no default on public's sequence.
    await c.query(`CREATE TABLE patient (LIKE public.patient INCLUDING ALL)`);
    await c.query(`ALTER TABLE patient ALTER COLUMN id DROP DEFAULT`);
    await c.query(`CREATE SEQUENCE patient_id_seq OWNED BY patient.id`);
    const indexes = await rows<{ name: string; def: string }>(
      c,
      `select indexname as name, indexdef as def from pg_indexes where schemaname = $1 and tablename = 'patient'`,
      [PLAN_SCHEMA]
    );
    const pkey = indexes.find((i) => /\(id\)$/.test(i.def))?.name ?? "?";
    const uhidIndex = indexes.find((i) => /UNIQUE/.test(i.def) && /\(uhid\)$/.test(i.def))?.name ?? "?";
    console.log(`throwaway ${PLAN_SCHEMA}.patient: primary key index ${pkey}, UHID index ${uhidIndex}`);

    let filled = 0;
    for (const size of [10_000, 100_000]) {
      // This year's UHIDs, running unbroken from serial 1 (the state that made the old page slow).
      await c.query(
        `insert into patient (id, uhid, name, age, sex, phone, address, created_at)
         select g, $1::text || lpad(g::text, greatest(5, length(g::text)), '0'),
                ($2::text[])[1 + g % ${NAMES.length}], 20 + g % 60, case when g % 2 = 0 then 'F' else 'M' end,
                '9' || lpad((440000000 + g)::text, 9, '0'), 'No. ' || (1 + g % 90) || ', Anna Salai, Chennai 600002',
                now() - interval '1 day'
           from generate_series($3::int, $4::int) g`,
        [prefix, NAMES, filled + 1, size]
      );
      filled = size;
      await c.query(`ANALYZE patient`);

      const states: [string, number, () => Promise<void>][] = [
        ["called", size + 1, async () => void (await c.query(`select setval('patient_id_seq', $1, true)`, [size]))],
        ["uncalled", size + 1, async () => void (await c.query(`select setval('patient_id_seq', $1, false)`, [size + 1]))],
        [
          "taken ahead (2 ids, 1 UHID)",
          size + 4,
          async () => {
            await c.query(`select setval('patient_id_seq', $1, false)`, [size + 1]);
            // Ids size+1 and size+2 held with another year's UHIDs; this year's UHID for size+3 held by a far-off id.
            await c.query(
              `insert into patient (id, uhid, name, age, sex, phone, address, created_at) values
                 ($1, $2, $3, 58, 'M', '9443100001', 'No. 3, Gandhi Road, Vellore 632001', $10),
                 ($4, $5, $6, 44, 'F', '9443100002', 'No. 8, Bazaar Street, Arcot 632503', $10),
                 ($7, $8, $9, 36, 'M', '9443100003', 'No. 21, Car Street, Ranipet 632401', now() - interval '2 days')`,
              [
                size + 1, formatUhid(size + 1, lastYear), NAMES[0],
                size + 2, formatUhid(size + 2, lastYear), NAMES[1],
                50_000_000 + size, formatUhid(size + 3, now), NAMES[2],
                lastYear,
              ]
            );
          },
        ],
      ];
      for (const [label, expected, arrange] of states) {
        await c.query("SAVEPOINT state");
        await arrange();
        const plan = await explain(c, now);
        await c.query("ROLLBACK TO SAVEPOINT state");
        // The sequence itself is read with a "Seq Scan on patient_id_seq": that one is expected.
        const tableScans = plan.scans.filter((s) => s.on === "patient" && !s.index);
        const used = new Set(plan.scans.map((s) => s.index));
        console.log(`\n${size} patients, sequence ${label}: start ${plan.start}, serial ${plan.serial} (${plan.serial - plan.start + 1} steps), ${plan.ms} ms`);
        console.log(`  scans: ${plan.scans.map(showScan).join("; ") || "none"}`);
        check(`  ${size} / ${label}: serial ${expected}`, plan.serial === expected, `got ${plan.serial}`);
        check(`  ${size} / ${label}: no scan of the whole patient table`, tableScans.length === 0, tableScans.map(showScan).join("; "));
        check(`  ${size} / ${label}: the probes use ${pkey} and ${uhidIndex}`, used.has(pkey) && used.has(uhidIndex));
        if (process.argv.includes("--plans")) console.log(plan.lines.map((l) => `    ${l}`).join("\n"));
      }
    }
  } finally {
    // Nothing of this is ever committed: the schema, the table, its rows and its sequence go with the rollback.
    await c.query("ROLLBACK").catch(() => undefined);
    console.log(`\nrolled back: ${PLAN_SCHEMA} was never committed`);
  }
}

/* ── main ───────────────────────────────────────────────────────────────── */

async function main() {
  const cmd = process.argv[2] ?? "";
  if (cmd === "uhid-plan" && process.argv.includes("--print-sql")) {
    console.log(expectedSerialSql(new Date()));
    return;
  }
  const commands: Record<string, (c: Client) => Promise<void>> = {
    "t5-plant": (c) => t5Plant(c, disposableSchema()),
    "t5-check": (c) => t5Check(c, disposableSchema()),
    "ended-advised": (c) => endedAdvisedPlant(c, disposableSchema()),
    "ended-advised-check": (c) => endedAdvisedCheck(c, disposableSchema()),
    "uhid-plan": (c) => uhidPlan(c),
  };
  const run = commands[cmd];
  if (!run) refuse(`unknown command "${cmd}": ${Object.keys(commands).join(", ")}`);
  if (cmd !== "uhid-plan") disposableSchema();
  const c = await connect();
  try {
    await run(c);
  } finally {
    await c.end();
  }
  if (failures) {
    console.log(`\n${failures} check(s) FAILED`);
    process.exitCode = 1;
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Refused ? `refused: ${e.message}` : e);
  process.exitCode = 2;
});
