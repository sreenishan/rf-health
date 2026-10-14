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
import { dayKey } from "../../reports/_lib/range";
import { beganAsOpdVisit } from "../../reports/_lib/report-data";
import { CRITICAL_WINDOW_HOURS, criticalOrders, criticalValueText } from "../../lab/_lib/queries";

/**
 * The dashboard's trend lines and alerts. Trends are counted per calendar day
 * in hospital time (the server runs on IST), bucketed with the same `dayKey`
 * the Reports screens use, so a sparkline's last point always equals the
 * card's "today" figure.
 */

const DAY_MS = 86_400_000;
export const TREND_DAYS = 7;

export type Trends = { opd: number[]; appointments: number[]; admissions: number[]; discharges: number[] };

export async function getTrends(todayStart: Date): Promise<Trends> {
  const from = new Date(todayStart.getTime() - (TREND_DAYS - 1) * DAY_MS);
  const end = new Date(todayStart.getTime() + DAY_MS);
  const keys = Array.from({ length: TREND_DAYS }, (_, i) => dayKey(new Date(from.getTime() + i * DAY_MS)));
  const bucket = (dates: (Date | null)[]) => {
    const counts = new Map(keys.map((k) => [k, 0]));
    for (const d of dates) if (d && counts.has(dayKey(d))) counts.set(dayKey(d), counts.get(dayKey(d))! + 1);
    return keys.map((k) => counts.get(k)!);
  };

  const opd = await db
    .select({ at: encounter.startedAt })
    .from(encounter)
    .where(and(beganAsOpdVisit(), gte(encounter.startedAt, from), lt(encounter.startedAt, end)));
  const appts = await db
    .select({ at: appointment.slotAt })
    .from(appointment)
    .where(and(ne(appointment.status, "cancelled"), gte(appointment.slotAt, from), lt(appointment.slotAt, end)));
  const admits = await db
    .select({ at: admission.admittedAt })
    .from(admission)
    .where(and(gte(admission.admittedAt, from), lt(admission.admittedAt, end)));
  const discharges = await db
    .select({ at: admission.dischargedAt })
    .from(admission)
    .where(and(gte(admission.dischargedAt, from), lt(admission.dischargedAt, end)));

  return {
    opd: bucket(opd.map((r) => r.at)),
    appointments: bucket(appts.map((r) => r.at)),
    admissions: bucket(admits.map((r) => r.at)),
    discharges: bucket(discharges.map((r) => r.at)),
  };
}

/** Today's OPD arrivals per clock hour, 0 to 23, counted as `getOpdActivity` counts them. */
export async function getArrivalsByHour(todayStart: Date): Promise<number[]> {
  const rows = await db
    .select({ at: encounter.startedAt })
    .from(encounter)
    .where(
      and(beganAsOpdVisit(), gte(encounter.startedAt, todayStart), lt(encounter.startedAt, new Date(todayStart.getTime() + DAY_MS)))
    );
  const hours = Array.from({ length: 24 }, () => 0);
  for (const r of rows) hours[r.at.getHours()]++;
  return hours;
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
  /** Who acts on it: "lab", "ward" (doctors, nurses), "beds" (front desk, nurses). */
  audience: "lab" | "ward" | "beds";
};

const VITALS_DUE_MS = 8 * 3_600_000;
const CLEANING_DUE_MS = 2 * 3_600_000;
/** Lab orders with critical values shown one by one; the rest are counted in one closing alert. */
const CRITICAL_ORDERS_SHOWN = 5;
/** Every critical result of the last 48 hours: what the closing "more" alert opens. */
const CRITICAL_LIST = "/lab/results?flag=critical";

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
 * `role` is the viewer's role: the dashboard passes its own user's, the header
 * alerts the signed-in user's.
 */
export async function getAlerts(
  now: Date,
  wards: { name: string; vacant: number; total: number }[],
  role: string
): Promise<Alert[]> {
  const alerts: Alert[] = [];

  const critical = await criticalOrders(new Date(now.getTime() - CRITICAL_WINDOW_HOURS * 3_600_000));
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

  // Inpatients in a bed now, with the time of their latest vitals.
  const inpatients = await db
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
    .where(isNull(admission.dischargedAt));
  const overdue = inpatients
    .map((p) => ({ ...p, since: p.lastVitals ? new Date(p.lastVitals) : p.admittedAt }))
    .filter((p) => now.getTime() - p.since.getTime() > VITALS_DUE_MS)
    .sort((a, b) => a.since.getTime() - b.since.getTime());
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

  const cleaning = await db
    .select({ id: bed.id, bedNumber: bed.bedNumber, since: bed.statusSince, wardName: ward.name })
    .from(bed)
    .innerJoin(ward, eq(ward.id, bed.wardId))
    .where(and(inArray(bed.status, ["cleaning"]), lt(bed.statusSince, new Date(now.getTime() - CLEANING_DUE_MS))));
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
