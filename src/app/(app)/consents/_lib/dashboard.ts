import "server-only";
import { sql, type SQL } from "drizzle-orm";
import {
  appUser,
  consultant,
  db,
  encounter,
  generalConsent,
  patient,
  procedureConsent,
  reportDeliveryConsent,
  surgery,
  valuablesDeclaration,
  valuablesItem,
} from "@/lib/db";
import {
  DASHBOARD_PAGE_SIZE,
  DASHBOARD_STATUSES,
  STATUS_KINDS,
  dashboardKindsShown,

  type DashboardFilters,
  type DashboardKind,
  type DashboardStatus,
} from "@/lib/consents";

/**
 * The consents dashboard's reads (Phase 8, B6). One list of every kind the
 * role may see (a UNION of the four tables, built only from those kinds, so a
 * kind left out is never read), filtered in SQL, so the tiles, the status
 * filter and the pages agree:
 *
 *  - the tiles count general and procedure consents by status, with every
 *    filter but the status;
 *  - "expired" is decided here exactly as effectiveStatus() and
 *    procedureShownStatus() decide it (dashboardStatus() in @/lib/consents,
 *    checked against this by consents-dashboard.spec): an accepted consent
 *    whose valid_until is at or before now, except a procedure consent whose
 *    surgery is completed or cancelled, which stays accepted;
 *  - "now" is passed in, so a page reads one moment throughout.
 *
 * The caller has checked the role (requirePageAccess) and passes the kinds
 * the role may see (consentsDashboardKinds in @/lib/access).
 */

export type DashboardRow = {
  kind: DashboardKind;
  id: number;
  patientId: number;
  patientName: string;
  uhid: string;
  age: number;
  sex: string;
  createdAt: Date;
  /** The status as stored (consent, valuables or report delivery). */
  stored: string;
  /** The tile it counts under; null for valuables, report delivery and a superseded consent. */
  bucket: DashboardStatus | null;
  validUntil: Date | null;
  consentVersion: string | null;
  surgeryId: number | null;
  surgeryStatus: string | null;
  surgeryProcedure: string | null;
  /** The procedure as written on the consent; the valuables item count; the report delivery scope. */
  detail: string | null;
  doctorName: string | null;
  /** A newer consent names it in supersedes_id. */
  hasSuccessor: boolean;
  /** Report delivery: another active consent covers the same reports, so no new one can be recorded yet. */
  scopeTaken: boolean;
};

const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;

/** One kind's rows, every column the same type in each, so the UNION lines up. */
function kindRows(kind: DashboardKind, now: Date): SQL {
  switch (kind) {
    case "general":
      return sql`
        select 'general'::text as kind, g.id, g.patient_id, g.created_at, g.status::text as stored,
          case
            when g.status = 'superseded' then null
            when g.status = 'accepted' and g.valid_until is not null and g.valid_until <= ${ts(now)} then 'expired'
            else g.status
          end::text as bucket,
          g.valid_until, g.consent_version::text as consent_version,
          null::int as surgery_id, null::text as surgery_status, null::text as surgery_procedure, null::text as detail,
          case when g.encounter_id is null and cu.role = 'doctor' then g.created_by end::int as doctor_user_id,
          e.consultant_id::int as doctor_consultant_id,
          coalesce(ec.name, case when g.encounter_id is null and cu.role = 'doctor' then cu.name end)::text as doctor_name,
          exists (select 1 from ${generalConsent} n where n.supersedes_id = g.id) as has_successor,
          false as scope_taken
        from ${generalConsent} g
        left join ${encounter} e on e.id = g.encounter_id
        left join ${consultant} ec on ec.id = e.consultant_id
        left join ${appUser} cu on cu.id = g.created_by`;
    case "procedure":
      return sql`
        select 'procedure'::text as kind, p.id, p.patient_id, p.created_at, p.status::text as stored,
          case
            when p.status = 'superseded' then null
            when p.status = 'accepted' and s.status in ('completed', 'cancelled') then 'accepted'
            when p.status = 'accepted' and p.valid_until is not null and p.valid_until <= ${ts(now)} then 'expired'
            else p.status
          end::text as bucket,
          p.valid_until, p.consent_version::text as consent_version,
          s.id::int as surgery_id, s.status::text as surgery_status, s.procedure_name::text as surgery_procedure,
          p.procedure_name::text as detail,
          p.doctor_user_id::int as doctor_user_id, null::int as doctor_consultant_id, du.name::text as doctor_name,
          exists (select 1 from ${procedureConsent} n where n.supersedes_id = p.id) as has_successor,
          false as scope_taken
        from ${procedureConsent} p
        join ${surgery} s on s.id = p.surgery_id
        left join ${appUser} du on du.id = p.doctor_user_id`;
    case "valuables":
      return sql`
        select 'valuables'::text as kind, v.id, v.patient_id, v.created_at, v.status::text as stored,
          null::text as bucket, null::timestamptz as valid_until, null::text as consent_version,
          null::int as surgery_id, null::text as surgery_status, null::text as surgery_procedure,
          (select count(*) from ${valuablesItem} i where i.declaration_id = v.id)::text as detail,
          null::int as doctor_user_id, null::int as doctor_consultant_id, null::text as doctor_name,
          false as has_successor, false as scope_taken
        from ${valuablesDeclaration} v`;
    case "report_delivery":
      return sql`
        select 'report_delivery'::text as kind, r.id, r.patient_id, r.created_at, r.status::text as stored,
          null::text as bucket, null::timestamptz as valid_until, r.consent_version::text as consent_version,
          null::int as surgery_id, null::text as surgery_status, null::text as surgery_procedure, r.scope::text as detail,
          null::int as doctor_user_id, null::int as doctor_consultant_id, null::text as doctor_name,
          false as has_successor,
          exists (
            select 1 from ${reportDeliveryConsent} o
            where o.patient_id = r.patient_id and o.status = 'active' and o.id <> r.id
              and (o.scope = 'all' or r.scope = 'all' or o.scope = r.scope)
          ) as scope_taken
        from ${reportDeliveryConsent} r`;
  }
}

function union(kinds: readonly DashboardKind[], now: Date): SQL {
  return sql.join(
    kinds.map((k) => kindRows(k, now)),
    sql` union all `
  );
}

/** Every filter but the status, on the union's columns (alias d). */
function where(f: DashboardFilters, withStatus: boolean): SQL {
  const parts: SQL[] = [sql`true`];
  if (f.patientId) parts.push(sql`d.patient_id = ${f.patientId}`);
  if (f.doctorId)
    parts.push(sql`(
      d.doctor_user_id = ${f.doctorId}
      or (d.doctor_consultant_id is not null and d.doctor_consultant_id = (
        select u.consultant_id from ${appUser} u where u.id = ${f.doctorId} and u.role = 'doctor'
      ))
    )`);
  if (f.from) parts.push(sql`d.created_at >= ${ts(f.from)}`);
  if (f.to) {
    const end = new Date(f.to.getFullYear(), f.to.getMonth(), f.to.getDate() + 1);
    parts.push(sql`d.created_at < ${ts(end)}`);
  }
  if (withStatus && f.status) parts.push(sql`d.bucket = ${f.status}`);
  return sql.join(parts, sql` and `);
}

export type DashboardCounts = Record<DashboardStatus, number>;

/** The tiles: general and procedure consents the role may see, by status, with every filter but the status. */
export async function dashboardCounts(visible: readonly DashboardKind[], f: DashboardFilters, now: Date): Promise<DashboardCounts> {
  const counts = Object.fromEntries(DASHBOARD_STATUSES.map((s) => [s, 0])) as DashboardCounts;
  const kinds = dashboardKindsShown(visible, { kind: f.kind, doctorId: f.doctorId }).filter((k) => STATUS_KINDS.includes(k));
  if (kinds.length === 0) return counts;
  const { rows } = await db.execute<{ bucket: string | null; n: number }>(sql`
    select d.bucket, count(*)::int as n
    from (${union(kinds, now)}) d
    where ${where(f, false)} and d.bucket is not null
    group by d.bucket
  `);
  for (const r of rows) if (r.bucket && r.bucket in counts) counts[r.bucket as DashboardStatus] = Number(r.n);
  return counts;
}

/** One page of the list, newest first, and how many rows match in all. */
export async function dashboardRows(
  visible: readonly DashboardKind[],
  f: DashboardFilters,
  now: Date,
  page: number
): Promise<{ total: number; rows: DashboardRow[] }> {
  const kinds = dashboardKindsShown(visible, f);
  if (kinds.length === 0) return { total: 0, rows: [] };
  const from = sql`(${union(kinds, now)}) d`;
  const totalRes = await db.execute<{ n: number }>(sql`select count(*)::int as n from ${from} where ${where(f, true)}`);
  const total = Number(totalRes.rows[0]?.n ?? 0);
  const pages = Math.max(1, Math.ceil(total / DASHBOARD_PAGE_SIZE));
  const p = Math.min(pages, Math.max(1, page));
  const { rows } = await db.execute<Record<string, unknown>>(sql`
    select d.*, pt.name as patient_name, pt.uhid, pt.age, pt.sex
    from ${from}
    join ${patient} pt on pt.id = d.patient_id
    where ${where(f, true)}
    order by d.created_at desc, d.kind, d.id desc
    limit ${DASHBOARD_PAGE_SIZE} offset ${(p - 1) * DASHBOARD_PAGE_SIZE}
  `);
  const date = (v: unknown) => (v == null ? null : v instanceof Date ? v : new Date(String(v)));
  return {
    total,
    rows: rows.map((r) => ({
      kind: r.kind as DashboardKind,
      id: Number(r.id),
      patientId: Number(r.patient_id),
      patientName: String(r.patient_name),
      uhid: String(r.uhid),
      age: Number(r.age),
      sex: String(r.sex),
      createdAt: date(r.created_at) as Date,
      stored: String(r.stored),
      bucket: (r.bucket as DashboardStatus | null) ?? null,
      validUntil: date(r.valid_until),
      consentVersion: (r.consent_version as string | null) ?? null,
      surgeryId: r.surgery_id == null ? null : Number(r.surgery_id),
      surgeryStatus: (r.surgery_status as string | null) ?? null,
      surgeryProcedure: (r.surgery_procedure as string | null) ?? null,
      detail: (r.detail as string | null) ?? null,
      doctorName: (r.doctor_name as string | null) ?? null,
      hasSuccessor: r.has_successor === true,
      scopeTaken: r.scope_taken === true,
    })),
  };
}

/** The doctor logins, for the doctor filter (by app_user id). */
export async function dashboardDoctors(): Promise<{ id: number; name: string }[]> {
  const { rows } = await db.execute<{ id: number; name: string }>(
    sql`select u.id, u.name from ${appUser} u where u.role = 'doctor' order by u.name, u.id`
  );
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name) }));
}

/** The patient with this UHID (exact, any case), for the patient filter; the address then carries the id only. */
export async function patientIdByUhid(uhid: string): Promise<number | null> {
  const value = uhid.trim().toUpperCase().slice(0, 40);
  if (!value) return null;
  const { rows } = await db.execute<{ id: number }>(sql`select p.id from ${patient} p where upper(p.uhid) = ${value} limit 1`);
  return rows[0] ? Number(rows[0].id) : null;
}

/** The filtered patient's name and UHID, shown beside the filter (never in the address). */
export async function dashboardPatient(id: number): Promise<{ id: number; name: string; uhid: string } | null> {
  const { rows } = await db.execute<{ id: number; name: string; uhid: string }>(
    sql`select p.id, p.name, p.uhid from ${patient} p where p.id = ${id}`
  );
  return rows[0] ? { id: Number(rows[0].id), name: String(rows[0].name), uhid: String(rows[0].uhid) } : null;
}


