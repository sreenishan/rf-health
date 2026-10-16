import { and, eq, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import {
  admission,
  appointment,
  bed,
  bedOccupancy,
  db,
  encounter,
  patient,
  vitals,
  ward,
} from "@/lib/db";
import { canAccess, landingFor } from "@/lib/access";
import { addDays, dayKey, type DateRange } from "../../reports/_lib/range";
import { beganAsOpdVisit } from "../../reports/_lib/report-data";
import {
  CRITICAL_WINDOW_HOURS,
  amendedOrders,
  amendedValueText,
  criticalOrders,
  criticalValueText,
  type AmendedOrder,
  type CriticalOrder,
} from "../../lab/_lib/queries";
import { addendumNotices, type AddendumNotice } from "../../radiology/_lib/queries";
import { CORRECTION_ALERT_HOURS } from "@/lib/result-corrections";
import { waitLabel } from "../../appointments/_lib/scheduling";
import { casualtyBoard, type CasualtyRow } from "../../emergency/_lib/board";
import { age, ago } from "./format";

/**
 * The dashboard's trend lines, appointment counts and alerts. Trends are
 * counted per calendar day in hospital time (the server runs on IST), bucketed
 * with the same `dayKey` the Reports screens use, so for a one-day period a
 * sparkline's last point equals the tile's figure, and for a longer period
 * its points add up to it.
 */

export type Trends = { opd: number[]; appointments: number[]; admissions: number[]; discharges: number[] };

/** One count per day for `days` days from local midnight `from`, read in one round of queries. */
export async function getTrends(from: Date, days: number): Promise<Trends> {
  const end = addDays(from, days);
  const keys = Array.from({ length: days }, (_, i) => dayKey(addDays(from, i)));
  const bucket = (dates: (Date | null)[]) => {
    const counts = new Map(keys.map((k) => [k, 0]));
    for (const d of dates) if (d && counts.has(dayKey(d))) counts.set(dayKey(d), counts.get(dayKey(d))! + 1);
    return keys.map((k) => counts.get(k)!);
  };

  const [opd, appts, admits, discharges] = await Promise.all([
    db
      .select({ at: encounter.startedAt })
      .from(encounter)
      .where(and(beganAsOpdVisit(), gte(encounter.startedAt, from), lt(encounter.startedAt, end))),
    db
      .select({ at: appointment.slotAt })
      .from(appointment)
      .where(and(ne(appointment.status, "cancelled"), gte(appointment.slotAt, from), lt(appointment.slotAt, end))),
    db
      .select({ at: admission.admittedAt })
      .from(admission)
      .where(and(gte(admission.admittedAt, from), lt(admission.admittedAt, end))),
    db
      .select({ at: admission.dischargedAt })
      .from(admission)
      .where(and(gte(admission.dischargedAt, from), lt(admission.dischargedAt, end))),
  ]);

  return {
    opd: bucket(opd.map((r) => r.at)),
    appointments: bucket(appts.map((r) => r.at)),
    admissions: bucket(admits.map((r) => r.at)),
    discharges: bucket(discharges.map((r) => r.at)),
  };
}

export type AppointmentCounts = {
  /** Every booking in the period except cancelled ones: the Appointments "Booked" figure. */
  total: number;
  /** Bookings per status (cancelled included). */
  byStatus: Record<string, number>;
};

/** Clinic bookings whose slot falls in the period, by status. */
export async function getAppointmentCounts(range: DateRange): Promise<AppointmentCounts> {
  const rows = await db
    .select({ status: appointment.status, n: sql<number>`count(*)::int` })
    .from(appointment)
    .where(and(gte(appointment.slotAt, range.from), lt(appointment.slotAt, range.end)))
    .groupBy(appointment.status);
  const byStatus: Record<string, number> = {};
  for (const r of rows) byStatus[r.status] = r.n;
  // A cancelled booking no longer counts as one of the period's appointments.
  const total = rows.reduce((n, r) => n + r.n, 0) - (byStatus.cancelled ?? 0);
  return { total, byStatus };
}

export type Alert = {
  key: string;
  severity: "critical" | "warn";
  title: string;
  detail: string;
  /** Where the dashboard (administrator) opens it. */
  href: string;
  /** A role's own screen for the same alert, where `href` is not one it can open. */
  hrefByRole?: Record<string, string>;
  at?: Date;
  /** Header notification text: no patient names, only UHIDs or locations. */
  brief: string;
  /**
   * Who acts on it: "lab", "ward" (doctors, nurses), "beds" (front desk,
   * nurses), "casualty" (doctors, nurses: a red casualty case still waiting),
   * "results" (the ordering doctor: a lab result amended or an imaging report
   * given an addendum after it was released or signed).
   */
  audience: "lab" | "ward" | "beds" | "casualty" | "results";
};

const VITALS_DUE_MS = 8 * 3_600_000;
const CLEANING_DUE_MS = 2 * 3_600_000;
/** Lab orders with critical values shown one by one; the rest are counted in one closing alert. */
const CRITICAL_ORDERS_SHOWN = 5;
/** Every critical result of the last 48 hours: what the closing "more" alert opens. */
const CRITICAL_LIST = "/lab/results?flag=critical";

export type OverdueInpatient = {
  admissionId: number;
  patientName: string;
  bedNumber: string;
  wardName: string;
  lastVitals: Date | null;
  /** The latest vitals, or the admission when none were recorded since. */
  since: Date;
};

/**
 * The facts every alert is built from, read once: critical lab values of the
 * last 48 hours, every inpatient in a bed with whether their vitals are
 * overdue, and beds left in cleaning for over two hours. The header bell
 * (`getAlerts`) lists them one by one; the dashboard groups them
 * (`attentionRows`). Both read these same facts.
 */
export type AlertFacts = {
  critical: CriticalOrder[];
  /** Inpatients in a bed now (open admission with an open bed occupancy). */
  inBed: number;
  /** Of those, the ones whose vitals are overdue, oldest first. */
  overdue: OverdueInpatient[];
  cleaning: { id: number; bedNumber: string; wardName: string; since: Date | null }[];
};

export async function getAlertFacts(now: Date): Promise<AlertFacts> {
  const [critical, inpatients, cleaning] = await Promise.all([
    criticalOrders(new Date(now.getTime() - CRITICAL_WINDOW_HOURS * 3_600_000)),
    // Inpatients in a bed now, with the time of their latest vitals.
    db
      .select({
        admissionId: admission.id,
        admittedAt: admission.admittedAt,
        patientName: patient.name,
        bedNumber: bed.bedNumber,
        wardName: ward.name,
        lastVitals: sql<Date | null>`(select max(${vitals.recordedAt}) from ${vitals} where ${vitals.encounterId} = ${encounter.id})`,
      })
      .from(admission)
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(bedOccupancy, and(eq(bedOccupancy.admissionId, admission.id), isNull(bedOccupancy.toTs)))
      .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .where(isNull(admission.dischargedAt)),
    db
      .select({ id: bed.id, bedNumber: bed.bedNumber, since: bed.statusSince, wardName: ward.name })
      .from(bed)
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .where(and(inArray(bed.status, ["cleaning"]), lt(bed.statusSince, new Date(now.getTime() - CLEANING_DUE_MS)))),
  ]);

  const overdue = inpatients
    .map((p) => ({ ...p, since: p.lastVitals ? new Date(p.lastVitals) : p.admittedAt }))
    .filter((p) => now.getTime() - p.since.getTime() > VITALS_DUE_MS)
    .sort((a, b) => a.since.getTime() - b.since.getTime())
    .map((p) => ({
      admissionId: p.admissionId,
      patientName: p.patientName,
      bedNumber: p.bedNumber,
      wardName: p.wardName,
      lastVitals: p.lastVitals ? new Date(p.lastVitals) : null,
      since: p.since,
    }));

  return { critical, inBed: inpatients.length, overdue, cleaning };
}

/**
 * What needs someone now, most serious first: critical lab values from the
 * last 48 hours, full wards, inpatients whose vitals are overdue, and beds
 * stuck in cleaning.
 *
 * Critical values are grouped per lab order (one alert per patient's order,
 * listing every critical analyte on it), newest first. For a role that can
 * open the critical results list, past the first few orders one more alert
 * says how many are left and opens that list. A role that cannot open it (a
 * doctor) gets every order as its own alert instead, each opening the
 * patient's record, so for no role is a critical result only a count.
 * Acknowledging an alert is not tracked: each stays for its 48 hours.
 *
 * `role` is the viewer's role (the header alerts pass the signed-in user's).
 *
 * `casualty` is the casualty board's own read (`casualtyBoard`). Every red
 * case still waiting for the doctor is its own critical alert, first in the
 * list, carried-over arrivals from before midnight included (HMIS-004,
 * HMIS-005). It leaves once the doctor calls the patient in.
 *
 * `corrections` (GAP-008): each lab order amended after release and each
 * imaging study given an addendum, already narrowed to the viewer's own
 * orders (`correctionNotices`), is its own alert after the critical values,
 * opening the patient's record for a doctor. A value amended to a critical one
 * is also a critical value above, from the moment of the amendment.
 *
 * This is the header bell's list: it names up to a few items one by one,
 * while the dashboard groups the same facts into one row per kind of signal
 * (`attentionRows`). Both are built from `getAlertFacts`.
 */
export function buildAlerts(
  facts: AlertFacts,
  wards: { name: string; vacant: number; total: number }[],
  role: string,
  now: Date,
  casualty: CasualtyRow[] = [],
  corrections: CorrectionNotices = { amended: [], addenda: [] }
): Alert[] {
  const alerts: Alert[] = [];

  // The board's order: the longest-waiting red case first.
  for (const r of casualty.filter((c) => c.level === "red" && c.waiting)) {
    alerts.push({
      key: `casualty-red-${r.id}`,
      severity: "critical",
      title: `Red casualty case waiting · ${r.patientName}`,
      detail: `${r.uhid} · ${r.complaint} · ${waitLabel(r.minutes)} since arrival`,
      href: "/emergency",
      at: r.arrivedAt,
      brief: `Red casualty case waiting · ${r.uhid}`,
      audience: "casualty",
    });
  }

  const { critical, overdue, cleaning } = facts;
  const shown = canAccess(role, CRITICAL_LIST.split("?")[0]) ? CRITICAL_ORDERS_SHOWN : critical.length;
  for (const c of critical.slice(0, shown)) {
    const [only] = c.values;
    alerts.push({
      key: `lab-order-${c.orderId}`,
      severity: "critical",
      title:
        c.values.length === 1
          ? `Critical ${only.analyte}: ${only.value}${only.unit ? ` ${only.unit}` : ""}`
          : `${c.values.length} critical values: ${c.values.map(criticalValueText).join(", ")}`,
      detail: `${c.patientName} · ${c.uhid} · ${c.testName}`,
      href: `/lab/results/${c.orderId}`,
      // A doctor reads the result on the patient's record, not the lab bench.
      hrefByRole: { doctor: `/patients/${c.patientId}?tab=investigations` },
      at: c.at,
      brief: `Critical ${c.values.map((v) => v.analyte).join(", ")} · ${c.uhid}`,
      audience: "lab",
    });
  }
  const rest = critical.slice(shown);
  if (rest.length > 0) {
    const values = rest.reduce((n, c) => n + c.values.length, 0);
    const more = `${rest.length} more critical ${rest.length === 1 ? "result" : "results"}`;
    alerts.push({
      key: "lab-more",
      severity: "critical",
      title: more,
      detail: `${values} critical ${values === 1 ? "value" : "values"} on ${rest.length} lab ${rest.length === 1 ? "order" : "orders"} in the last ${CRITICAL_WINDOW_HOURS} hours`,
      // The full list. Only roles that can open it get this alert (see `shown`).
      href: CRITICAL_LIST,
      at: rest[0].at,
      brief: more,
      audience: "lab",
    });
  }

  // Results corrected after the doctor could have read them (GAP-008).
  for (const o of corrections.amended) {
    alerts.push({
      key: `lab-amended-${o.orderId}`,
      severity: "warn",
      title: `Amended result · ${o.testName}`,
      detail: `${o.patientName} · ${o.uhid}${o.values.length ? ` · ${o.values.map(amendedValueText).join(", ")}` : ""}`,
      href: `/lab/results/${o.orderId}`,
      hrefByRole: { doctor: `/patients/${o.patientId}?tab=investigations` },
      at: o.at,
      brief: `Amended ${o.testName} · ${o.uhid}`,
      audience: "results",
    });
  }
  for (const a of corrections.addenda) {
    alerts.push({
      key: `imaging-addendum-${a.orderId}`,
      severity: "warn",
      title: `Addendum to ${a.studyName}`,
      detail: `${a.patientName} · ${a.uhid} · ${a.reason}${a.signerName ? `, signed by ${a.signerName}` : ""}`,
      href: `/radiology/report/${a.orderId}`,
      hrefByRole: { doctor: `/patients/${a.patientId}?tab=investigations` },
      at: a.at,
      brief: `Addendum to ${a.studyName} · ${a.uhid}`,
      audience: "results",
    });
  }

  for (const w of wards) {
    if (w.total > 0 && w.vacant === 0) {
      alerts.push({
        key: `ward-${w.name}`,
        severity: "critical",
        title: `${w.name} is full`,
        detail: `All ${w.total} beds occupied or unavailable`,
        href: "/beds",
        brief: `${w.name} is full`,
        audience: "beds",
      });
    }
  }

  for (const p of overdue.slice(0, 3)) {
    alerts.push({
      key: `vitals-${p.admissionId}`,
      severity: "warn",
      title: `Vitals overdue · ${p.patientName}`,
      detail: `${p.wardName} ${p.bedNumber} · ${p.lastVitals ? "last recorded" : "none since admission"} ${hoursAgo(now, p.since)}`,
      href: `/doctor/inpatients/${p.admissionId}`,
      // Nurses record vitals on their own ward chart.
      hrefByRole: { nurse: `/nurse/inpatients/${p.admissionId}` },
      at: p.since,
      brief: `Vitals overdue · ${p.wardName} ${p.bedNumber}`,
      audience: "ward",
    });
  }
  if (overdue.length > 3) {
    alerts.push({
      key: "vitals-more",
      severity: "warn",
      title: `${overdue.length - 3} more inpatients with vitals overdue`,
      detail: "Over 8 hours since the last recording",
      href: "/nurse/inpatients",
      hrefByRole: { doctor: "/doctor/inpatients" },
      brief: `${overdue.length - 3} more inpatients with vitals overdue`,
      audience: "ward",
    });
  }

  if (cleaning.length > 0) {
    alerts.push({
      key: "cleaning",
      severity: "warn",
      title: `${cleaning.length} ${cleaning.length === 1 ? "bed" : "beds"} waiting on housekeeping`,
      detail: cleaning
        .slice(0, 4)
        .map((b) => `${b.wardName} ${b.bedNumber}`)
        .join(", "),
      href: "/beds",
      brief: `${cleaning.length} ${cleaning.length === 1 ? "bed" : "beds"} waiting on housekeeping`,
      audience: "beds",
    });
  }

  return alerts;
}

/** Lab results amended and imaging reports given an addendum, in the alert window. */
export type CorrectionNotices = { amended: AmendedOrder[]; addenda: AddendumNotice[] };

/**
 * Amendments and addenda of the last CORRECTION_ALERT_HOURS (GAP-008), for
 * the doctor who ordered them: the consultant of the visit the test or study
 * was ordered on. `consultantId` null (the administrator, or a doctor login
 * not linked to a consultant) reads every one.
 *
 * Who has looked at the corrected result is not tracked, so a notice stays
 * for the whole window and then leaves, as a critical value's alert does.
 */
export async function correctionNotices(now: Date, consultantId: number | null): Promise<CorrectionNotices> {
  const since = new Date(now.getTime() - CORRECTION_ALERT_HOURS * 3_600_000);
  const [amended, addenda] = await Promise.all([amendedOrders(since), addendumNotices(since)]);
  const mine = <T extends { consultantId: number }>(rows: T[]) =>
    consultantId === null ? rows : rows.filter((r) => r.consultantId === consultantId);
  return { amended: mine(amended), addenda: mine(addenda) };
}

/**
 * The header bell's alerts for this role (see `buildAlerts`). The casualty
 * board is read only for a viewer who receives casualty alerts, and the
 * amendments and addenda only for one who receives result alerts (`results`:
 * whose orders, see `correctionNotices`).
 */
export async function getAlerts(
  now: Date,
  wards: { name: string; vacant: number; total: number }[],
  role: string,
  {
    casualty = false,
    results = null,
  }: { casualty?: boolean; results?: { consultantId: number | null } | null } = {}
): Promise<Alert[]> {
  const [facts, board, corrections] = await Promise.all([
    getAlertFacts(now),
    casualty ? casualtyBoard(now) : Promise.resolve([] as CasualtyRow[]),
    results ? correctionNotices(now, results.consultantId) : Promise.resolve({ amended: [], addenda: [] }),
  ]);
  return buildAlerts(facts, wards, role, now, board, corrections);
}

/**
 * Where this alert takes someone in this role: their own screen for it when
 * there is one, and never a screen the role cannot open.
 */
export function alertHrefFor(alert: Alert, role: string): string {
  const href = alert.hrefByRole?.[role] ?? alert.href;
  return canAccess(role, href.split("?")[0]) ? href : landingFor(role);
}

function hoursAgo(now: Date, then: Date) {
  const h = Math.floor((now.getTime() - then.getTime()) / 3_600_000);
  return h >= 48 ? `${Math.floor(h / 24)} days ago` : `${h} h ago`;
}

/* ── The dashboard's Needs Attention ─────────────────────────────────────── */

export type AttentionRow = {
  key: string;
  severity: "critical" | "warn";
  title: string;
  detail: string;
  href: string;
  /** What the link does, said as an action ("Open bed board"). */
  verb: string;
  at?: Date;
  /** Named items behind a grouped row, longest waiting first. */
  more?: { label: string; href: string }[];
};

/** Red cases still waiting at Casualty, as the casualty board counts them. */
export type CasualtySignal = { redWaiting: number; longestRed: number };

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * Needs Attention on the dashboard: one row per kind of signal, critical
 * first, each naming how many and how long, and opening the screen where it
 * is dealt with. Built from the same facts as the header bell, which lists up
 * to a few items one by one instead of grouping them.
 *
 * `boardWards` is the bed board's own ward list, so "full" here is the full
 * the bed board shows.
 */
export function attentionRows(
  facts: AlertFacts,
  boardWards: { name: string; vacant: number; total: number }[],
  now: Date,
  casualty?: CasualtySignal
): AttentionRow[] {
  const rows: AttentionRow[] = [];
  const { critical, overdue, cleaning, inBed } = facts;

  if (critical.length > 0) {
    const n = critical.length;
    const unreleased = critical.filter((c) => !c.released).length;
    rows.push({
      key: "critical-results",
      severity: "critical",
      title: `${n} critical ${plural(n, "result", "results")} in the last ${CRITICAL_WINDOW_HOURS} hours`,
      detail: `${unreleased > 0 ? `${unreleased} not yet released` : "all released"} · newest ${ago(now, critical[0].at)}`,
      href: CRITICAL_LIST,
      verb: "Open critical results",
      at: critical[0].at,
    });
  }

  for (const w of boardWards) {
    if (w.total > 0 && w.vacant === 0) {
      rows.push({
        key: `ward-${w.name}`,
        severity: "critical",
        title: `${w.name} is full`,
        detail: `All ${w.total} beds occupied or unavailable`,
        href: "/beds",
        verb: "Open bed board",
      });
    }
  }

  if (casualty && casualty.redWaiting > 0) {
    const r = casualty.redWaiting;
    rows.push({
      key: "casualty-red",
      severity: "critical",
      title: `${r} red ${plural(r, "case", "cases")} waiting in Casualty`,
      detail: `longest ${waitLabel(casualty.longestRed)} since arrival`,
      href: "/emergency",
      verb: "Open casualty board",
    });
  }

  if (overdue.length > 0) {
    const k = overdue.length;
    // Ward tally in the bed board's ward order; any ward it does not list goes last.
    const order = new Map(boardWards.map((w, i) => [w.name, i]));
    const tally = new Map<string, number>();
    for (const p of overdue) tally.set(p.wardName, (tally.get(p.wardName) ?? 0) + 1);
    const wards = [...tally.entries()]
      .sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99) || a[0].localeCompare(b[0]))
      .map(([name, count]) => `${name} ${count}`)
      .join(" · ");
    rows.push({
      key: "vitals-overdue",
      severity: "warn",
      title: `${k} of ${inBed} ${plural(inBed, "inpatient", "inpatients")} ${plural(k, "has", "have")} vitals overdue`,
      detail: `${wards} · longest ${age(now, overdue[0].since)} since the last recording or admission`,
      href: "/nurse/inpatients",
      verb: "Open nurse worklist",
      at: overdue[0].since,
      more: overdue.slice(0, 5).map((p) => ({
        label: `${p.wardName} ${p.bedNumber} · ${p.patientName} · ${p.lastVitals ? "last recorded" : "none since admission"} ${hoursAgo(now, p.since)}`,
        href: `/doctor/inpatients/${p.admissionId}`,
      })),
    });
  }

  if (cleaning.length > 0) {
    const n = cleaning.length;
    const oldest = cleaning.reduce<Date | null>(
      (m, b) => (b.since && (!m || b.since.getTime() < m.getTime()) ? b.since : m),
      null
    );
    const named = cleaning
      .slice(0, 4)
      .map((b) => `${b.wardName} ${b.bedNumber}`)
      .join(", ");
    rows.push({
      key: "cleaning",
      severity: "warn",
      title: `${n} ${plural(n, "bed", "beds")} waiting on housekeeping over 2 hours`,
      detail: `${named}${n > 4 ? ` and ${n - 4} more` : ""}${oldest ? ` · longest ${age(now, oldest)}` : ""}`,
      href: "/beds",
      verb: "Open bed board",
    });
  }

  return rows;
}
