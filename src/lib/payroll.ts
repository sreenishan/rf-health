import { fmtIsoDate, isIsoDate } from "@/lib/staff";
import { inr } from "@/lib/money";
import { addIsoDays, calendarDays, monthLabel, monthRange } from "@/lib/leave";

/**
 * Staff and payroll (hospital feedback step 5f, owner approval 18 Nov 2026,
 * step 5 design note section 3): the vocabulary and the pure rules, shared by
 * the payroll screens, the register's CSV, the payslip, the actions
 * (src/app/actions/payroll.ts) and the demo seed. No server imports.
 *
 * Every amount is whole rupees. Deductions are amounts Accounts enters: no
 * rule here calculates PF, ESI, professional tax or TDS (owner's decision).
 *
 *  - The structure in force for a month is the latest whose effective date
 *    is on or before the month's first day, for the whole month: a structure
 *    effective mid-month (a raise from the 15th) first applies to the next
 *    month. Someone with no structure on the first day (a new joiner) is paid
 *    from the first structure that starts within the month.
 *  - Days payable = days in the month, less the days before joining and
 *    after leaving, less the approved leave without pay that falls on the
 *    days employed in the month (a half day is 0.5).
 *  - Earnings are paid pro rata: the month's full earnings x days payable /
 *    days in the month, rounded to the nearest rupee (half a rupee rounds
 *    up), shared out over basic, HRA, conveyance and other allowance so the
 *    parts add up to that figure exactly (largest remainder).
 *  - Fixed deductions are taken in full, never pro rata. Net pay is never
 *    below nought: what the deductions could not take is "not recovered",
 *    shown on the line and the payslip, for Accounts to recover in a later
 *    month with an extra deduction.
 *  - Someone working in the month with no structure in force has a line
 *    saying "structure not set", with every amount nought: not paid.
 */

/* ── Vocabulary ──────────────────────────────────────────────────────────── */

export type PayrollMonthStatus = "draft" | "finalised";
export const PAYROLL_STATUS_LABEL: Record<PayrollMonthStatus, string> = { draft: "Draft", finalised: "Finalised" };
export const PAYROLL_STATUS_TONE: Record<PayrollMonthStatus, "info" | "done"> = { draft: "info", finalised: "done" };

export type AdjustmentKind = "arrears" | "bonus" | "extra_deduction";
export const ADJUSTMENT_KINDS: readonly AdjustmentKind[] = ["arrears", "bonus", "extra_deduction"];
export const ADJUSTMENT_KIND_LABEL: Record<AdjustmentKind, string> = {
  arrears: "Arrears",
  bonus: "Bonus",
  extra_deduction: "Extra deduction",
};
export function isAdjustmentKind(v: string): v is AdjustmentKind {
  return (ADJUSTMENT_KINDS as readonly string[]).includes(v);
}

/** The earnings of a structure, in order, with their labels. */
export const EARNINGS = [
  { key: "basic", label: "Basic" },
  { key: "hra", label: "HRA" },
  { key: "conveyance", label: "Conveyance" },
  { key: "otherAllowance", label: "Other allowance" },
] as const;
/** The fixed deductions of a structure, in order, with their labels. */
export const DEDUCTIONS = [
  { key: "pf", label: "PF" },
  { key: "esi", label: "ESI" },
  { key: "professionalTax", label: "Professional tax" },
  { key: "tds", label: "TDS" },
  { key: "otherDeduction", label: "Other deduction" },
] as const;

export type EarningKey = (typeof EARNINGS)[number]["key"];
export type DeductionKey = (typeof DEDUCTIONS)[number]["key"];
export type StructureAmounts = Record<EarningKey | DeductionKey, number>;

/** The most any one amount may be (a CHECK in SQL): ₹1,00,00,000. */
export const AMOUNT_MAX = 10_000_000;
/** Free text kept short: a note or a reason. */
export const PAYROLL_TEXT_MAX = 300;

export const earningsOf = (s: Pick<StructureAmounts, EarningKey>) => s.basic + s.hra + s.conveyance + s.otherAllowance;
export const deductionsOf = (s: Pick<StructureAmounts, DeductionKey>) => s.pf + s.esi + s.professionalTax + s.tds + s.otherDeduction;

/**
 * An amount from a form: whole rupees, commas, spaces and ₹ allowed, blank
 * as nought. Null when it is not a whole number from 0 to AMOUNT_MAX.
 */
export function readAmount(raw: string): number | null {
  const s = raw.replace(/[,\s₹]/g, "");
  if (s === "") return 0;
  if (!/^\d{1,9}$/.test(s)) return null;
  const n = Number(s);
  return n <= AMOUNT_MAX ? n : null;
}

/* ── Months ──────────────────────────────────────────────────────────────── */

/** "2026-11" when it is a month from 2000 to 2100, else null. */
export function readMonth(raw: string | undefined | null): string | null {
  const s = (raw ?? "").trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) return null;
  const y = Number(s.slice(0, 4));
  return y >= 2000 && y <= 2100 ? s : null;
}

/** The register's month as stored (its first day) from "2026-11". */
export const monthFirstDay = (month: string) => `${month}-01`;

/** "2026-11" from a stored first day. */
export const monthKey = (firstDay: string) => firstDay.slice(0, 7);

/** "November 2026" from a stored first day or from "2026-11". */
export const registerMonthLabel = (m: string) => monthLabel(m.slice(0, 7));

/** The days in a month ("2026-02": 28). */
export function daysIn(month: string): number {
  const { first, last } = monthRange(month.slice(0, 7));
  return calendarDays(first, last);
}

/* ── The structure in force ──────────────────────────────────────────────── */

/**
 * The structure in force for a month (`first`, `last`: its first and last
 * day): the latest effective on or before the first day; failing one, the
 * earliest that starts within the month (a new joiner). Null when neither.
 */
export function structureFor<T extends { effectiveFrom: string }>(structures: readonly T[], first: string, last: string): T | null {
  let onFirst: T | null = null;
  let within: T | null = null;
  for (const s of structures) {
    if (s.effectiveFrom <= first) {
      if (!onFirst || s.effectiveFrom > onFirst.effectiveFrom) onFirst = s;
    } else if (s.effectiveFrom <= last) {
      if (!within || s.effectiveFrom < within.effectiveFrom) within = s;
    }
  }
  return onFirst ?? within;
}

/** The structure in force on a day (the latest effective on or before it), or null. */
export function structureOn<T extends { effectiveFrom: string }>(structures: readonly T[], day: string): T | null {
  let best: T | null = null;
  for (const s of structures) if (s.effectiveFrom <= day && (!best || s.effectiveFrom > best.effectiveFrom)) best = s;
  return best;
}

/* ── Days ────────────────────────────────────────────────────────────────── */

/**
 * The days of the month a staff member worked here: from the later of the
 * first day and the joining date to the earlier of the last day and the day
 * they left. Null when none (joined after it, or left before it).
 */
export function employedSpan(
  person: { joiningDate: string; leftOn: string | null },
  first: string,
  last: string
): { from: string; to: string } | null {
  const from = person.joiningDate > first ? person.joiningDate : first;
  const to = person.leftOn && person.leftOn < last ? person.leftOn : last;
  return from <= to ? { from, to } : null;
}

/**
 * Leave without pay on the days employed: each approved request's days that
 * fall within `from` to `to`, a half day as 0.5.
 */
export function lwpDaysWithin(requests: readonly { fromDate: string; toDate: string; halfDay: boolean }[], from: string, to: string): number {
  let days = 0;
  for (const r of requests) {
    const a = r.fromDate > from ? r.fromDate : from;
    const b = r.toDate < to ? r.toDate : to;
    if (a > b) continue;
    days += r.halfDay ? 0.5 : calendarDays(a, b);
  }
  return days;
}

/* ── Pro rata ────────────────────────────────────────────────────────────── */

/**
 * `amount` x `payable` / `days`, rounded to the nearest rupee, half up.
 * Exact: `payable` is in half days, so all of it is integer arithmetic.
 */
export function proRata(amount: number, payable: number, days: number): number {
  const num = amount * Math.round(payable * 2);
  const den = days * 2;
  const q = Math.floor(num / den);
  return 2 * (num - q * den) >= den ? q + 1 : q;
}

/**
 * The earnings paid for `payable` of `days` days: the gross is proRata of the
 * full earnings, shared over the parts by largest remainder (ties to the
 * earlier part), so the parts add up to the gross exactly and none is more
 * than its full rate.
 */
export function earnedParts(parts: readonly number[], payable: number, days: number): { parts: number[]; gross: number } {
  const half = Math.round(payable * 2);
  const den = days * 2;
  const gross = proRata(
    parts.reduce((a, b) => a + b, 0),
    payable,
    days
  );
  const floors = parts.map((p) => Math.floor((p * half) / den));
  const rests = parts.map((p, i) => p * half - floors[i] * den);
  let extra = gross - floors.reduce((a, b) => a + b, 0);
  const order = parts.map((_, i) => i).sort((a, b) => rests[b] - rests[a] || a - b);
  const out = [...floors];
  for (const i of order) {
    if (extra <= 0) break;
    if (rests[i] > 0) {
      out[i] += 1;
      extra -= 1;
    }
  }
  return { parts: out, gross };
}

/** Net pay and what was not recovered, from the line's figures: net never below nought. */
export function netOf(l: { grossEarned: number; additions: number; deductionsTotal: number; extraDeductions: number }): {
  netPay: number;
  unrecovered: number;
} {
  const raw = l.grossEarned + l.additions - l.deductionsTotal - l.extraDeductions;
  return raw >= 0 ? { netPay: raw, unrecovered: 0 } : { netPay: 0, unrecovered: -raw };
}

/* ── A line ──────────────────────────────────────────────────────────────── */

export type LineStaff = {
  id: number;
  name: string;
  employeeNo: string;
  designation: string;
  departmentName: string;
  joiningDate: string;
  leftOn: string | null;
};

export type LineStructure = StructureAmounts & { id: number; effectiveFrom: string };

/** A line as generated, ready to insert (with the month's id). */
export type LineValues = {
  staffId: number;
  structureId: number | null;
  employeeNo: string;
  staffName: string;
  departmentName: string;
  designation: string;
  daysInMonth: number;
  daysNotEmployed: number;
  lwpDays: number;
  daysPayable: number;
  basic: number;
  hra: number;
  conveyance: number;
  otherAllowance: number;
  earnedBasic: number;
  earnedHra: number;
  earnedConveyance: number;
  earnedOtherAllowance: number;
  grossEarned: number;
  pf: number;
  esi: number;
  professionalTax: number;
  tds: number;
  otherDeduction: number;
  deductionsTotal: number;
  additions: number;
  extraDeductions: number;
  netPay: number;
  unrecovered: number;
};

/**
 * One staff member's line for a month (`month`, "2026-11"), or null when
 * they did not work in it. `structure`: the one in force (structureFor), or
 * null ("structure not set": every amount nought). `lwp`: their approved
 * leave without pay overlapping the month.
 */
export function lineFor(
  month: string,
  person: LineStaff,
  structure: LineStructure | null,
  lwp: readonly { fromDate: string; toDate: string; halfDay: boolean }[]
): LineValues | null {
  const { first, last } = monthRange(month.slice(0, 7));
  const days = calendarDays(first, last);
  const span = employedSpan(person, first, last);
  if (!span) return null;
  const daysNotEmployed = days - calendarDays(span.from, span.to);
  const lwpDays = lwpDaysWithin(lwp, span.from, span.to);
  const daysPayable = Math.max(0, days - daysNotEmployed - lwpDays);
  const base = {
    staffId: person.id,
    employeeNo: person.employeeNo,
    staffName: person.name,
    departmentName: person.departmentName,
    designation: person.designation,
    daysInMonth: days,
    daysNotEmployed,
    lwpDays,
    daysPayable,
    additions: 0,
    extraDeductions: 0,
  };
  if (!structure) {
    return {
      ...base,
      structureId: null,
      basic: 0,
      hra: 0,
      conveyance: 0,
      otherAllowance: 0,
      earnedBasic: 0,
      earnedHra: 0,
      earnedConveyance: 0,
      earnedOtherAllowance: 0,
      grossEarned: 0,
      pf: 0,
      esi: 0,
      professionalTax: 0,
      tds: 0,
      otherDeduction: 0,
      deductionsTotal: 0,
      netPay: 0,
      unrecovered: 0,
    };
  }
  const earned = earnedParts([structure.basic, structure.hra, structure.conveyance, structure.otherAllowance], daysPayable, days);
  const deductionsTotal = deductionsOf(structure);
  const net = netOf({ grossEarned: earned.gross, additions: 0, deductionsTotal, extraDeductions: 0 });
  return {
    ...base,
    structureId: structure.id,
    basic: structure.basic,
    hra: structure.hra,
    conveyance: structure.conveyance,
    otherAllowance: structure.otherAllowance,
    earnedBasic: earned.parts[0],
    earnedHra: earned.parts[1],
    earnedConveyance: earned.parts[2],
    earnedOtherAllowance: earned.parts[3],
    grossEarned: earned.gross,
    pf: structure.pf,
    esi: structure.esi,
    professionalTax: structure.professionalTax,
    tds: structure.tds,
    otherDeduction: structure.otherDeduction,
    deductionsTotal,
    ...net,
  };
}

/** The register's totals over its lines. */
export function registerTotals(
  lines: readonly { structureId: number | null; grossEarned: number; deductionsTotal: number; additions: number; extraDeductions: number; netPay: number; unrecovered: number }[]
) {
  const t = { staff: lines.length, paid: 0, notSet: 0, gross: 0, deductions: 0, additions: 0, net: 0, unrecovered: 0 };
  for (const l of lines) {
    if (l.structureId === null) t.notSet += 1;
    else t.paid += 1;
    t.gross += l.grossEarned;
    t.deductions += l.deductionsTotal + l.extraDeductions;
    t.additions += l.additions;
    t.net += l.netPay;
    t.unrecovered += l.unrecovered;
  }
  return t;
}

/* ── As the audit trail records them ─────────────────────────────────────── */

/** A month's totals as its audit rows record them (generated, generated again, finalised). */
export const REGISTER_TOTAL_LABELS = {
  staff: "Staff",
  paid: "Paid",
  notSet: "Structure not set",
  gross: "Gross earnings",
  deductions: "Deductions",
  net: "Net pay",
};
export function registerTotalsShown(lines: Parameters<typeof registerTotals>[0]): Record<keyof typeof REGISTER_TOTAL_LABELS, string> {
  const t = registerTotals(lines);
  return {
    staff: String(t.staff),
    paid: String(t.paid),
    notSet: String(t.notSet),
    gross: inr(t.gross),
    deductions: inr(t.deductions),
    net: inr(t.net),
  };
}

/** A structure's fields as its audit rows record them: every amount (owner: "amounts recorded"). */
export const STRUCTURE_FIELD_LABELS: Record<string, string> = {
  effectiveFrom: "Effective from",
  ...Object.fromEntries([...EARNINGS, ...DEDUCTIONS].map((f) => [f.key, f.label])),
  note: "Note",
};
export function structureShown(r: { effectiveFrom: string; note: string | null } & StructureAmounts): Record<string, string | null> {
  return {
    effectiveFrom: fmtIsoDate(r.effectiveFrom),
    ...Object.fromEntries([...EARNINGS, ...DEDUCTIONS].map((f) => [f.key, inr(r[f.key])])),
    note: r.note,
  };
}

/** "31", "29.5": days as shown. */
export function fmtPayDays(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** Why the line pays fewer days than the month has, in words, or null. */
export function daysNote(l: { daysNotEmployed: number; lwpDays: number }): string | null {
  const parts: string[] = [];
  if (l.daysNotEmployed > 0) parts.push(`${l.daysNotEmployed} ${l.daysNotEmployed === 1 ? "day" : "days"} not employed`);
  if (l.lwpDays > 0) parts.push(`${fmtPayDays(l.lwpDays)} ${l.lwpDays === 1 ? "day" : "days"} leave without pay`);
  return parts.length ? parts.join(", ") : null;
}

/* ── In words (the payslip) ──────────────────────────────────────────────── */

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

/** 0 to 99 in words ("" for 0). */
function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
}

/** 0 to 999 in words ("" for 0). */
function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const rest = belowHundred(n % 100);
  return [h ? `${ONES[h]} Hundred` : "", rest].filter(Boolean).join(" ");
}

/**
 * Whole rupees in words, the Indian way: "Rupees Twenty Three Thousand Four
 * Hundred Only" (crore, lakh, thousand, hundred). "Rupees Zero Only" for 0.
 */
export function rupeesInWords(amount: number): string {
  let n = Math.max(0, Math.round(amount));
  if (n === 0) return "Rupees Zero Only";
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${crore >= 1000 ? belowThousand(Math.floor(crore / 1000)) + " Thousand " : ""}${belowThousand(crore % 1000)} Crore`.replace(/\s+/g, " ").trim());
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (n) parts.push(belowThousand(n));
  return `Rupees ${parts.join(" ")} Only`;
}

/* ── Dates on a structure ────────────────────────────────────────────────── */

/**
 * Why an effective date is refused for this staff member, or null: a real
 * date, not before they joined, not after they left.
 */
export function effectiveRefusal(effectiveFrom: string, person: { joiningDate: string; leftOn: string | null; name: string }): string | null {
  if (!isIsoDate(effectiveFrom)) return "Give the date the structure takes effect.";
  if (effectiveFrom < person.joiningDate) return `${person.name} joined on ${fmtIsoDate(person.joiningDate)}. A structure cannot take effect before that.`;
  if (person.leftOn && effectiveFrom > person.leftOn) return `${person.name} left on ${fmtIsoDate(person.leftOn)}. A structure cannot take effect after that.`;
  return null;
}

/** When a structure effective on `day` is first paid: its own month when it starts on the 1st, else the next. */
export function firstPaidMonth(day: string): string {
  return day.endsWith("-01") ? day.slice(0, 7) : addIsoDays(`${day.slice(0, 7)}-01`, 40).slice(0, 7);
}

/* ── CSV ─────────────────────────────────────────────────────────────────── */

/**
 * One CSV field: quoted when it holds a comma, a quote or a line break; a
 * text starting with =, +, -, @ or a tab is prefixed with an apostrophe so a
 * spreadsheet never reads it as a formula. Numbers are written as they are.
 */
export function csvField(v: string | number): string {
  if (typeof v === "number") return String(v);
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (fields: (string | number)[]) => fields.map(csvField).join(",");
