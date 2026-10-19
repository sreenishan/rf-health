// Read-only consistency checks of the test-data batch written by scripts/test-data.ts
// (patients with phones 70000xxxxx and everything hanging off them). Prints each check;
// exits 1 if any "bad" count is not 0 or a patient has no consent record.
//   npm run db:testdata:check  /  npm run db:testdata:check:prod
// Prints which database it reads first (project reference and port only); the :prod run
// refuses when a DATABASE_URL in the shell would win over .env.prod.local (./database-target.mjs).
import pg from "pg";
import { checkDatabaseTarget } from "./database-target.mjs";
const schema = process.argv[2] ?? "public";
if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`not a schema name: ${schema}`);
checkDatabaseTarget();
let failed = 0;
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
// One read-only transaction, rolled back: SET LOCAL lasts only for it, so nothing sticks to
// the transaction pooler's shared backend (a session-level SET through port 6543 would reach
// whoever uses that backend next), and nothing can be written.
await c.query("begin read only");
try {
  await c.query(`set local search_path = ${schema}`);
  const q = async (label, s) => { const r = (await c.query(s)).rows; if (r.length === 1 && (Number(r[0].bad) > 0 || (label.startsWith("patients without") && Number(r[0].n) > 0))) failed++; console.log(label.padEnd(44), JSON.stringify(r.length === 1 && Object.keys(r[0]).length <= 3 ? r[0] : r)); };
  const B = `(select id from patient where regexp_replace(phone,'\\D','','g') like '70000%')`;
  const E = `(select id from encounter where patient_id in ${B})`;
  await q("patients (count, uhid range)", `select count(*)::int n, min(uhid) lo, max(uhid) hi from patient where id in ${B}`);
  await q("patients without consent", `select count(*)::int n from patient p where p.id in ${B} and not exists (select 1 from patient_consent c where c.patient_id = p.id)`);
  await q("uhid matches id", `select count(*)::int bad from patient where id in ${B} and uhid <> 'RFH/' || to_char(created_at at time zone 'Asia/Kolkata','YYYY') || '/' || lpad(id::text,5,'0')`);
  await q("today's queue by status", `select status, count(*)::int n from encounter where id in ${E} and (started_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date group by 1 order by 1`);
  await q("visit timeline violations", `select count(*)::int bad from encounter e join patient p on p.id = e.patient_id where e.id in ${E} and (e.started_at < p.created_at or e.started_at > now())`);
  await q("vitals/note after visit start", `select count(*)::int bad from encounter e where e.id in ${E} and (exists (select 1 from vitals v where v.encounter_id=e.id and v.recorded_at < e.started_at) or exists (select 1 from clinical_note n where n.encounter_id=e.id and n.created_at < e.started_at))`);
  await q("notes per consulted visit <> 1", `select count(*)::int bad from encounter e where e.id in ${E} and e.status='consulted' and (select count(*) from clinical_note n where n.encounter_id=e.id) <> 1`);
  await q("notes by template", `select template_key, count(*)::int n, count(*) filter (where authored_by is not null)::int signed_by_login from clinical_note where encounter_id in ${E} group by 1 order by 1`);
  // A row an amendment adds keeps the report's release time with a later entry time, by design (reviseLabResult).
  await q("lab stage chain violations", `select count(*)::int bad from lab_order o join lab_sample s on s.lab_order_id=o.id left join lab_result r on r.lab_order_id=o.id where o.encounter_id in ${E} and (s.collected_at < o.ordered_at or r.entered_at < s.collected_at or (r.validated_at < r.entered_at and not exists (select 1 from lab_result_revision v where v.lab_result_id = r.id and v.stage = 'after_release')))`);
  await q("lab orders by stage", `select case when s.id is null then 'ordered' when not exists (select 1 from lab_result r where r.lab_order_id=o.id) then 'collected' when exists (select 1 from lab_result r where r.lab_order_id=o.id and r.validated_at is null) then 'resulted' else 'validated' end stage, count(*)::int n from lab_order o left join lab_sample s on s.lab_order_id=o.id where o.encounter_id in ${E} group by 1 order by 1`);
  await q("imaging as lab orders (must be 0)", `select count(*)::int bad from lab_order where encounter_id in ${E} and test_name in ('X-Ray Chest PA View','X-Ray Limb / Joint (AP & Lateral)','Ultrasound Abdomen & Pelvis','CT Brain (Plain)','Electrocardiogram (ECG)','2D Echocardiography')`);
  await q("radiology by status", `select status, count(*)::int n from radiology_order where encounter_id in ${E} group by 1 order by 1`);
  await q("sample numbers", `select min(sample_no) lo, max(sample_no) hi, count(*)::int n from lab_sample where lab_order_id in (select id from lab_order where encounter_id in ${E})`);
  await q("follow-ups (status, overdue, due 7d)", `select status, count(*)::int n, count(*) filter (where due_on < date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')::int overdue from follow_up where patient_id in ${B} group by 1`);
  await q("held-slot duplicates (all data)", `select count(*)::int bad from (select consultant_id, slot_at from appointment where status in ('booked','confirmed','arrived','seen','no_show') group by 1,2 having count(*)>1) x`);
  await q("appointment slots off the grid", `select count(*)::int bad from appointment where patient_id in ${B} and to_char(slot_at at time zone 'Asia/Kolkata','HH24:MI') not in ('09:00','09:15','09:30','09:45','10:00','10:15','10:30','10:45','11:00','11:15','11:30','11:45','12:00','12:15','12:30','12:45','16:00','16:15','16:30','16:45','17:00','17:15','17:30','17:45')`);
  await q("new consultants", `select name, department, reg_no from consultant where reg_no like 'SMC/7%' order by id`);
  await q("visits per consultant (new batch)", `select c.name, count(*)::int n from encounter e join consultant c on c.id=e.consultant_id where e.id in ${E} group by 1 order by 1`);
} finally {
  await c.query("rollback").catch(() => {});
  await c.end();
}
console.log(failed ? `${failed} check(s) FAILED` : "all checks passed");
process.exit(failed ? 1 : 0);
