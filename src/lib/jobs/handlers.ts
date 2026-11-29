import "server-only";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, lt, lte, max, ne, notInArray, or, sql } from "drizzle-orm";
import {
  admission,
  approvalRequest,
  auditLog,
  bed,
  bedCensusSnapshot,
  bedOccupancy,
  claim,
  clinicalNote,
  db,
  departmentRequest,
  encounter,
  followUp,
  labOrder,
  medicationAdministration,
  medicationStop,
  preauth,
  prescription,
  radiologyOrder,
  receipt,
  refund,
  asset,
  securityEvent,
  session,
  ward,
} from "@/lib/db";
import { inventoryByDrug, wardStockBelowMinimum } from "@/lib/inventory-overview-data";
import { duePlans, maintenanceTeam } from "@/lib/maintenance-data";
import { OVERDUE_AFTER_MIN, OVERDUE_FLAG_HOURS } from "@/lib/mar";
import { CLOSED_VISIT_STATUSES } from "@/lib/visit-closure";
import {
  AUDIT_ARCHIVE_MONTHS,
  COVER_REMINDER_DAYS,
  BACKUP_TIMEOUT_MIN,
  JOB_ROW_LIMIT,
  LAB_TAT_HOURS,
  CLAIM_CHASE_DAYS,
  PREAUTH_CHASE_HOURS,
  RADIOLOGY_TAT_HOURS,
  STUCK_REQUEST_DAYS,
  TAT_LOOKBACK_DAYS,
  addIsoDays,
  archiveCutoff,
  archiveText,
  censusByWard,
  censusDayFor,
  collectionsAlerts,
  collectionsByMode,
  collectionsDayFor,
  collectionsText,
  coverAlerts,
  coverReminders,
  failedLoginReport,
  followUpAlerts,
  followUpsTomorrow,
  insuranceAlerts,
  insuranceChase,
  istDayRange,
  istToday,
  istTomorrow,
  lateOrders,
  maintenanceDue,
  maintenanceDueAlerts,
  overdueDoseAlerts,
  overdueDosesByWard,
  securityAlerts,
  stockAlerts,
  stockReport,
  stuckAlerts,
  stuckRequests,
  turnaroundAlerts,
  type AlertDraft,
  type JobName,
  type MarStayInput,
} from "@/lib/jobs/rules";

/**
 * Each background job's reads (and its one permitted write, where it has
 * one), handing the rows to the pure rules in @/lib/jobs/rules. The runner
 * (@/lib/jobs/runner) records the run and writes the alerts.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export type JobResult = { summary: string; alerts: AlertDraft[]; details?: Record<string, unknown> };
export type JobContext = { now: Date };
type Handler = (ctx: JobContext) => Promise<JobResult>;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* 1 ── Overdue doses ─────────────────────────────────────────────────────── */

async function overdueDoses({ now }: JobContext): Promise<JobResult> {
  const stays = await db
    .select({ id: admission.id, encounterId: admission.encounterId, admittedAt: admission.admittedAt, dischargedAt: admission.dischargedAt })
    .from(admission)
    .where(isNull(admission.dischargedAt))
    .orderBy(asc(admission.id))
    .limit(JOB_ROW_LIMIT);
  if (stays.length === 0) return { summary: "No open stays.", alerts: [], details: { stays: 0 } };
  const ids = stays.map((s) => s.id);
  const encounters = stays.map((s) => s.encounterId);
  const earliest = new Date(Math.min(...stays.map((s) => s.admittedAt.getTime())));

  const wards = await db
    .select({ admissionId: bedOccupancy.admissionId, wardId: ward.id, wardName: ward.name })
    .from(bedOccupancy)
    .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
    .innerJoin(ward, eq(ward.id, bed.wardId))
    .where(and(inArray(bedOccupancy.admissionId, ids), isNull(bedOccupancy.toTs)));
  const lines = await db
    .select({ id: prescription.id, encounterId: prescription.encounterId, orderedAt: prescription.orderedAt, frequency: prescription.frequency, duration: prescription.duration })
    .from(prescription)
    .where(and(inArray(prescription.encounterId, encounters), gte(prescription.orderedAt, earliest)))
    .limit(JOB_ROW_LIMIT * 10);
  const stops = lines.length
    ? await db
        .select({ prescriptionId: medicationStop.prescriptionId, stoppedAt: medicationStop.stoppedAt })
        .from(medicationStop)
        .where(inArray(medicationStop.prescriptionId, lines.map((l) => l.id)))
    : [];
  const recorded = await db
    .select({ admissionId: medicationAdministration.admissionId, prescriptionId: medicationAdministration.prescriptionId, dueAt: medicationAdministration.dueAt })
    .from(medicationAdministration)
    .where(
      and(
        inArray(medicationAdministration.admissionId, ids),
        isNotNull(medicationAdministration.dueAt),
        gte(medicationAdministration.dueAt, new Date(now.getTime() - OVERDUE_FLAG_HOURS * HOUR - DAY)),
      ),
    );
  // When each visit's OPD consultation was signed (consultedAt in @/lib/mar-data, for many visits at once).
  const consulted = await db
    .select({ encounterId: clinicalNote.encounterId, at: max(clinicalNote.createdAt) })
    .from(clinicalNote)
    .where(and(inArray(clinicalNote.encounterId, encounters), sql`(${clinicalNote.payload} ->> '_mode') is distinct from 'round'`))
    .groupBy(clinicalNote.encounterId);

  const wardOf = new Map(wards.map((w) => [w.admissionId, w]));
  const stopOf = new Map(stops.map((s) => [s.prescriptionId, s.stoppedAt]));
  const consultedOf = new Map(consulted.map((c) => [c.encounterId, c.at]));
  const input: MarStayInput[] = stays.map((s) => ({
    admissionId: s.id,
    wardId: wardOf.get(s.id)?.wardId ?? null,
    wardName: wardOf.get(s.id)?.wardName ?? null,
    admittedAt: s.admittedAt,
    dischargedAt: s.dischargedAt,
    consultedAt: consultedOf.get(s.encounterId) ?? null,
    lines: lines.filter((l) => l.encounterId === s.encounterId).map((l) => ({ ...l, stoppedAt: stopOf.get(l.id) ?? null })),
    recorded: new Set(recorded.filter((r) => r.admissionId === s.id).map((r) => `${r.prescriptionId}@${r.dueAt!.getTime()}`)),
  }));
  const byWard = overdueDosesByWard(input, now);
  const doses = byWard.reduce((n, w) => n + w.doses, 0);
  return {
    summary: doses
      ? `${plural(doses, "dose")} more than ${OVERDUE_AFTER_MIN} min overdue in ${plural(byWard.length, "ward")} (${stays.length} open stays read).`
      : `No dose overdue (${stays.length} open stays read).`,
    alerts: overdueDoseAlerts(byWard, now),
    details: { stays: stays.length, wards: byWard.map((w) => ({ ward: w.wardName, doses: w.doses, patients: w.patients })) },
  };
}

/* 2 ── Maintenance due ───────────────────────────────────────────────────── */

async function maintenanceDueJob({ now }: JobContext): Promise<JobResult> {
  const today = istToday(now);
  const plans = (await duePlans(today)).slice(0, JOB_ROW_LIMIT);
  const due = maintenanceDue(plans, today);
  const team = (await maintenanceTeam()).map((u) => u.id);
  return {
    summary: `${due.overdue} plans overdue, ${due.dueSoon} due soon, ${due.withoutJob} with no job raised; ${team.length} on the maintenance team. No ticket raised.`,
    alerts: maintenanceDueAlerts(due, team, today),
    details: { ...due, team: team.length },
  };
}

/* 3 ── Warranty and AMC ──────────────────────────────────────────────────── */

async function coverRemindersJob({ now }: JobContext): Promise<JobResult> {
  const today = istToday(now);
  const until = addIsoDays(today, Math.max(...COVER_REMINDER_DAYS));
  const assets = await db
    .select({ id: asset.id, assetTag: asset.assetTag, name: asset.name, status: asset.status, warrantyEnd: asset.warrantyEnd, amcEnd: asset.amcEnd })
    .from(asset)
    .where(
      and(
        ne(asset.status, "disposed"),
        or(and(gte(asset.warrantyEnd, today), lte(asset.warrantyEnd, until)), and(gte(asset.amcEnd, today), lte(asset.amcEnd, until))),
      ),
    )
    .orderBy(asc(asset.assetTag))
    .limit(JOB_ROW_LIMIT);
  const due = coverReminders(assets, today);
  const team = (await maintenanceTeam()).map((u) => u.id);
  return {
    summary: `${plural(due.length, "warranty or AMC end", "warranty or AMC ends")} within 30 days (${due.filter((d) => d.bucket === 7).length} within 7).`,
    alerts: coverAlerts(due, team),
    details: { covers: due.map((d) => ({ assetTag: d.assetTag, kind: d.kind, date: d.date, step: d.bucket })) },
  };
}

/* 4 ── Stuck requests ────────────────────────────────────────────────────── */

async function stuckRequestsJob({ now }: JobContext): Promise<JobResult> {
  const cutoff = new Date(now.getTime() - STUCK_REQUEST_DAYS * DAY);
  const staff = await db
    .select({ id: approvalRequest.id, status: approvalRequest.status, currentApproverId: approvalRequest.currentApproverId, updatedAt: approvalRequest.updatedAt })
    .from(approvalRequest)
    .where(and(eq(approvalRequest.status, "pending"), lt(approvalRequest.updatedAt, cutoff)))
    .orderBy(asc(approvalRequest.updatedAt))
    .limit(JOB_ROW_LIMIT);
  const dept = await db
    .select({ id: departmentRequest.id, status: departmentRequest.status, currentApprover: departmentRequest.currentApprover, updatedAt: departmentRequest.updatedAt })
    .from(departmentRequest)
    .where(and(inArray(departmentRequest.status, ["pending", "maintenance_check"]), lt(departmentRequest.updatedAt, cutoff)))
    .orderBy(asc(departmentRequest.updatedAt))
    .limit(JOB_ROW_LIMIT);
  const stuck = stuckRequests(staff, dept, now);
  const team = stuck.some((s) => s.waitingOn === "maintenance") ? (await maintenanceTeam()).map((u) => u.id) : [];
  return {
    summary: `${stuck.filter((s) => s.kind === "staff").length} staff and ${stuck.filter((s) => s.kind === "dept").length} department requests waiting more than ${STUCK_REQUEST_DAYS} days. No approval moved.`,
    alerts: stuckAlerts(stuck, team, now),
    details: { stuck: stuck.map((s) => ({ kind: s.kind, id: s.id, days: s.days, waitingOn: typeof s.waitingOn === "string" ? s.waitingOn : "approver" })) },
  };
}

/* 5 ── Turnaround ────────────────────────────────────────────────────────── */

async function turnaroundJob({ now }: JobContext): Promise<JobResult> {
  const lookback = new Date(now.getTime() - TAT_LOOKBACK_DAYS * DAY);
  const closed = [...CLOSED_VISIT_STATUSES] as string[];
  const lab = await db
    .select({ orderedAt: labOrder.orderedAt })
    .from(labOrder)
    .innerJoin(encounter, eq(encounter.id, labOrder.encounterId))
    .where(
      and(
        gte(labOrder.orderedAt, lookback),
        lte(labOrder.orderedAt, new Date(now.getTime() - LAB_TAT_HOURS * HOUR)),
        notInArray(encounter.status, closed),
        sql`not exists (select 1 from lab_result r where r.lab_order_id = ${labOrder.id} and r.validated_at is not null)`,
      ),
    )
    .limit(JOB_ROW_LIMIT);
  const rad = await db
    .select({ orderedAt: radiologyOrder.orderedAt })
    .from(radiologyOrder)
    .innerJoin(encounter, eq(encounter.id, radiologyOrder.encounterId))
    .where(
      and(
        gte(radiologyOrder.orderedAt, lookback),
        lte(radiologyOrder.orderedAt, new Date(now.getTime() - RADIOLOGY_TAT_HOURS * HOUR)),
        ne(radiologyOrder.status, "reported"),
        notInArray(encounter.status, closed),
      ),
    )
    .limit(JOB_ROW_LIMIT);
  const l = lateOrders(lab, now, LAB_TAT_HOURS);
  const r = lateOrders(rad, now, RADIOLOGY_TAT_HOURS);
  return {
    summary: `${l.late} lab orders past ${LAB_TAT_HOURS} h, ${r.late} imaging studies past ${RADIOLOGY_TAT_HOURS} h.`,
    alerts: turnaroundAlerts(l, r, now),
    details: { lab: l, radiology: r },
  };
}

/* 6 ── Bed census ────────────────────────────────────────────────────────── */

async function bedCensus({ now }: JobContext): Promise<JobResult> {
  // Run just after midnight IST: the beds as the day that just ended left them.
  const day = censusDayFor(now);
  const beds = await db
    .select({ wardId: bed.wardId, wardName: ward.name, status: bed.status })
    .from(bed)
    .innerJoin(ward, eq(ward.id, bed.wardId))
    .limit(JOB_ROW_LIMIT * 5);
  const rows = censusByWard(beds);
  if (rows.length)
    await db
      .insert(bedCensusSnapshot)
      .values(rows.map((r) => ({ day, takenAt: now, ...r })))
      .onConflictDoUpdate({
        target: [bedCensusSnapshot.day, bedCensusSnapshot.wardId],
        set: {
          wardName: sql`excluded.ward_name`,
          total: sql`excluded.total`,
          occupied: sql`excluded.occupied`,
          vacant: sql`excluded.vacant`,
          reserved: sql`excluded.reserved`,
          cleaning: sql`excluded.cleaning`,
          maintenance: sql`excluded.maintenance`,
          takenAt: sql`excluded.taken_at`,
        },
      });
  const occupied = rows.reduce((n, r) => n + r.occupied, 0);
  const total = rows.reduce((n, r) => n + r.total, 0);
  return {
    summary: `Census for ${day}: ${occupied} of ${total} beds occupied in ${plural(rows.length, "ward")}.`,
    alerts: [],
    details: { day, occupied, total, wards: rows.length },
  };
}

/* 7 ── Day-end collections ───────────────────────────────────────────────── */

async function dayEndCollections({ now }: JobContext): Promise<JobResult> {
  // Run just after midnight IST: the whole of the day that just ended.
  const day = collectionsDayFor(now);
  const { start, end } = istDayRange(day);
  const receipts = await db
    .select({ mode: receipt.mode, amount: receipt.amount, cancelledAt: receipt.cancelledAt })
    .from(receipt)
    .where(and(gte(receipt.receivedAt, start), lt(receipt.receivedAt, end)))
    .limit(JOB_ROW_LIMIT * 10);
  const refunds = await db
    .select({ mode: refund.mode, amount: refund.amount })
    .from(refund)
    .where(and(gte(refund.refundedAt, start), lt(refund.refundedAt, end)))
    .limit(JOB_ROW_LIMIT * 10);
  const c = collectionsByMode(
    receipts.map((r) => ({ mode: r.mode, amount: r.amount, cancelled: r.cancelledAt !== null })),
    refunds,
  );
  return { summary: collectionsText(c, day), alerts: collectionsAlerts(c, day), details: { day, ...c } };
}

/* 8 ── Stock ─────────────────────────────────────────────────────────────── */

async function stockAlertsJob({ now }: JobContext): Promise<JobResult> {
  const drugs = await inventoryByDrug({}, now);
  const short = await wardStockBelowMinimum({});
  const r = stockReport(drugs, short);
  return {
    summary: `${r.belowReorder} drugs below reorder level, ${r.expiring} with stock expiring within 90 days, ${short.length} ward stock items below minimum.`,
    alerts: stockAlerts(r, istToday(now)),
    details: { belowReorder: r.belowReorder, expiring: r.expiring, wardShort: r.wardShort },
  };
}

/* 9 ── Follow-ups ────────────────────────────────────────────────────────── */

async function followUpReminders({ now }: JobContext): Promise<JobResult> {
  const { day, start, end } = istTomorrow(now);
  const rows = await db
    .select({ dueOn: followUp.dueOn, status: followUp.status })
    .from(followUp)
    .where(and(inArray(followUp.status, ["recommended", "booked"]), gte(followUp.dueOn, start), lt(followUp.dueOn, end)))
    .limit(JOB_ROW_LIMIT);
  const n = followUpsTomorrow(rows, now);
  return { summary: `${plural(n, "follow-up")} due on ${day}.`, alerts: followUpAlerts(n, now), details: { day, due: n } };
}

/* 10 ── Insurance chase ──────────────────────────────────────────────────── */

async function insuranceChaseJob({ now }: JobContext): Promise<JobResult> {
  const preauths = await db
    .select({ status: preauth.status, requestedAt: preauth.requestedAt })
    .from(preauth)
    .where(and(eq(preauth.status, "requested"), lte(preauth.requestedAt, new Date(now.getTime() - PREAUTH_CHASE_HOURS * HOUR))))
    .limit(JOB_ROW_LIMIT);
  const claims = await db
    .select({ status: claim.status, submittedAt: claim.submittedAt })
    .from(claim)
    .where(and(inArray(claim.status, ["submitted", "queried"]), lte(claim.submittedAt, new Date(now.getTime() - CLAIM_CHASE_DAYS * DAY))))
    .limit(JOB_ROW_LIMIT);
  const r = insuranceChase(preauths, claims, now);
  return {
    summary: `${r.preauths} pre-authorisations awaiting the payer over ${PREAUTH_CHASE_HOURS} h, ${r.claims} claims unsettled over ${CLAIM_CHASE_DAYS} days.`,
    alerts: insuranceAlerts(r, istToday(now)),
    details: { ...r },
  };
}

/* 11 ── Session and security sweep ───────────────────────────────────────── */

async function securitySweep({ now }: JobContext): Promise<JobResult> {
  // Expired sessions only: a session past expires_at is refused at sign-in
  // already (@/lib/auth); this only removes the dead rows. Nothing else is deleted.
  const expired = db.select({ id: session.id }).from(session).where(lt(session.expiresAt, now)).limit(JOB_ROW_LIMIT);
  const removed = await db.delete(session).where(inArray(session.id, expired)).returning({ id: session.id });
  const events = await db
    .select({ targetUserId: securityEvent.targetUserId })
    .from(securityEvent)
    .where(and(eq(securityEvent.action, "sign_in.refused"), gte(securityEvent.at, new Date(now.getTime() - HOUR)), lte(securityEvent.at, now)))
    .limit(JOB_ROW_LIMIT * 5);
  const r = failedLoginReport(events);
  return {
    summary: `${plural(removed.length, "expired session")} removed; ${r.total} refused sign-ins in the last hour, ${r.flagged.length} logins at or over the report line.`,
    alerts: securityAlerts(r, now),
    details: { sessionsRemoved: removed.length, refused: r.total, flagged: r.flagged, unknown: r.unknown },
  };
}

/* 12 ── Nightly backup (offline runner only) ─────────────────────────────── */

async function nightlyBackup(): Promise<JobResult> {
  if (process.env.VERCEL) throw new Error("The nightly backup runs on the hospital server only (npm run jobs -- nightly-backup), never on Vercel.");
  // The same node and loader flags this runner was started with (tsx's, the
  // react-server condition, the env file), so scripts/backup.ts runs exactly
  // as `npm run db:backup` would, into ./backups under the label "nightly".
  const script = path.join(process.cwd(), "scripts", "backup.ts");
  const res = spawnSync(process.execPath, [...process.execArgv, script, "backup", "nightly"], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: BACKUP_TIMEOUT_MIN * 60_000 });
  const out = (res.stdout ?? "").trim().split("\n").filter(Boolean);
  if (res.status !== 0) throw new Error(`scripts/backup.ts exited with ${res.status ?? res.signal}: ${(res.stderr ?? "").trim().split("\n").pop() ?? "no message"}`);
  return { summary: out[out.length - 1] ?? "Backup finished.", alerts: [], details: { lines: out.slice(-5) } };
}

/* 13 ── Audit-log archive report ─────────────────────────────────────────── */

async function auditArchiveReport({ now }: JobContext): Promise<JobResult> {
  const cutoff = archiveCutoff(now);
  const before = istDayRange(cutoff).start;
  const [a] = await db.select({ n: count() }).from(auditLog).where(lt(auditLog.at, before));
  const [s] = await db.select({ n: count() }).from(securityEvent).where(lt(securityEvent.at, before));
  const counts = { audit: Number(a?.n ?? 0), security: Number(s?.n ?? 0) };
  return { summary: archiveText(counts, cutoff), alerts: [], details: { cutoff, months: AUDIT_ARCHIVE_MONTHS, ...counts } };
}

export const HANDLERS: Record<JobName, Handler> = {
  "overdue-doses": overdueDoses,
  "maintenance-due": maintenanceDueJob,
  "cover-reminders": coverRemindersJob,
  "stuck-requests": stuckRequestsJob,
  turnaround: turnaroundJob,
  "bed-census": bedCensus,
  "day-end-collections": dayEndCollections,
  "stock-alerts": stockAlertsJob,
  "follow-up-reminders": followUpReminders,
  "insurance-chase": insuranceChaseJob,
  "security-sweep": securitySweep,
  "nightly-backup": nightlyBackup,
  "audit-archive-report": auditArchiveReport,
};
