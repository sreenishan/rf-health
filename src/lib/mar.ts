/**
 * Medication Administration Record (MAR): owner decisions, 28 Nov 2026
 * (migration 0032). Pure rules: no database, no React, so the pages, the
 * server actions and the specs read the same ones.
 *
 * Owner decisions:
 *  - Nurses and doctors record doses; only a doctor stops a medicine early,
 *    with a reason (the administrator does neither: clinical, D-09).
 *  - Standard due times (MAR_TIMES), in India Standard Time.
 *  - A dose is overdue 1 hour after its due time. Nothing is marked missed
 *    automatically: a nurse records it as given late (with the time it was
 *    actually given) or as held, refused or missed, with a reason.
 *  - Billing and stock are unchanged: recording a dose charges nothing and
 *    moves no stock (the ward's stock and medicine requests do that, as before).
 *
 * Which medicines: the prescription lines on the stay's encounter ordered at
 * or after the admission and after the OPD consultation was signed
 * (marLine). Lines from the OPD consultation that led
 * to the admission are the take-home prescription and stay off the chart.
 *
 * Due times run from the order for the duration ("5 days" is 5 x 24 hours
 * from the order; "1 month" is 30 days; "Continue" and anything else has no
 * end), until a doctor stops the line or the patient is discharged. STAT is
 * one dose, due at the order. SOS, and any frequency not on the pad's list
 * (a line written before the list), has no set times: a dose is recorded
 * when it is given.
 */

const IST_OFFSET_MS = 330 * 60_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Due times for each scheduled frequency, as minutes after midnight IST (1440 is 24:00, the next day's 00:00). */
export const MAR_TIMES: Readonly<Record<string, readonly number[]>> = {
  "1-0-0": [8 * 60],
  "0-1-0": [14 * 60],
  "0-0-1": [21 * 60],
  "1-0-1": [8 * 60, 20 * 60],
  "1-1-1": [8 * 60, 14 * 60, 20 * 60],
  "1-1-1-1": [6 * 60, 12 * 60, 18 * 60, 24 * 60],
};

/** Overdue this long after the due time (owner decision: 1 hour). */
export const OVERDUE_AFTER_MIN = 60;
/** A dose may be recorded from this long before its due time (given a little early). */
export const RECORD_EARLY_MIN = 60;
/** Overdue is flagged for this long; an older dose with no record reads "Not recorded" on its day. */
export const OVERDUE_FLAG_HOURS = 24;
/** A time given may be this far ahead of the server's clock (a watch a little fast), no more. */
export const CLOCK_SKEW_MIN = 5;
export const REASON_MIN = 3;
export const REASON_MAX = 500;
export const NOTE_MAX = 500;

export const DOSE_OUTCOMES = ["given", "held", "refused", "missed"] as const;
export type DoseOutcome = (typeof DOSE_OUTCOMES)[number];
export const OUTCOME_LABEL: Record<DoseOutcome, string> = {
  given: "Given",
  held: "Held",
  refused: "Refused",
  missed: "Missed",
};

/** scheduled: set due times; stat: one dose at the order; prn: recorded when given (SOS, or no set times). */
export type MarKind = "scheduled" | "stat" | "prn";

export function marKind(frequency: string): MarKind {
  if (frequency === "STAT") return "stat";
  if (MAR_TIMES[frequency]) return "scheduled";
  return "prn";
}

/** The course length in days, or null when it runs until stopped or discharge ("Continue", or not a known duration). */
export function courseDays(duration: string): number | null {
  const d = duration.trim();
  if (d === "1 month") return 30;
  const m = /^(\d{1,3}) days?$/.exec(d);
  if (m) {
    const n = Number(m[1]);
    return n >= 1 ? n : null;
  }
  return null;
}

export type MarLineInput = { orderedAt: Date; frequency: string; duration: string };
export type MarStay = { admittedAt: Date; dischargedAt: Date | null };

/**
 * On the chart: a line ordered at or after the admission and after the OPD
 * consultation was signed (`consultedAt`, the visit's last consultation note,
 * null if it had none). Both bounds count: the admission time is typed in
 * whole minutes and may be backdated, so a take-home line written a few
 * seconds before the admission, or before a backdated one, is still off.
 */
export function marLine(line: { orderedAt: Date }, stay: { admittedAt: Date }, consultedAt: Date | null = null): boolean {
  const t = line.orderedAt.getTime();
  return t >= stay.admittedAt.getTime() && (consultedAt === null || t > consultedAt.getTime());
}

/** When the course ends by its duration (exclusive), or null. STAT ends with its one dose. */
export function courseEnd(line: MarLineInput): Date | null {
  if (marKind(line.frequency) === "stat") return new Date(line.orderedAt.getTime() + 1);
  const days = courseDays(line.duration);
  return days === null ? null : new Date(line.orderedAt.getTime() + days * DAY);
}

/** The first moment no dose is due any more: the course's end, the stop, or the discharge, whichever is first. */
export function lineEnd(line: MarLineInput, stay: MarStay, stoppedAt: Date | null): Date | null {
  const ends = [courseEnd(line), stoppedAt, stay.dischargedAt].filter((d): d is Date => d !== null);
  return ends.length === 0 ? null : new Date(Math.min(...ends.map((d) => d.getTime())));
}

export type LineStatus = "active" | "stopped" | "completed" | "discharged";

/** Where the line stands at `now`. */
export function lineStatus(line: MarLineInput, stay: MarStay, stoppedAt: Date | null, now: Date): LineStatus {
  if (stoppedAt && stoppedAt.getTime() <= now.getTime()) return "stopped";
  const end = courseEnd(line);
  if (end && end.getTime() <= now.getTime()) return "completed";
  if (stay.dischargedAt && stay.dischargedAt.getTime() <= now.getTime()) return "discharged";
  return "active";
}

export const LINE_STATUS_LABEL: Record<LineStatus, string> = {
  active: "Active",
  stopped: "Stopped",
  completed: "Course complete",
  discharged: "Discharged",
};

/** The IST calendar day of an instant, yyyy-mm-dd. */
export function istDayKey(d: Date): string {
  const t = new Date(d.getTime() + IST_OFFSET_MS);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

/** Midnight IST that starts the day yyyy-mm-dd, or null when it is not a real date. */
export function istDayStart(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const utc = Date.UTC(y, mo - 1, d);
  const back = new Date(utc);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return new Date(utc - IST_OFFSET_MS);
}

/** The day after yyyy-mm-dd (or before, with -1). */
export function shiftDayKey(key: string, days: number): string {
  const start = istDayStart(key);
  return start ? istDayKey(new Date(start.getTime() + days * DAY + HOUR)) : key;
}

/**
 * Every due time of a line in [from, to), in order. Scheduled: the frequency's
 * clock times on each IST day, from the order (a time at or after it) to the
 * line's end. STAT: the order itself. SOS and lines with no set times: none.
 */
export function dueTimes(line: MarLineInput, stay: MarStay, stoppedAt: Date | null, from: Date, to: Date): Date[] {
  const kind = marKind(line.frequency);
  if (kind === "prn") return [];
  const end = lineEnd(line, stay, stoppedAt);
  const lo = Math.max(from.getTime(), line.orderedAt.getTime());
  const hi = Math.min(to.getTime(), end ? end.getTime() : Infinity);
  if (lo >= hi) return [];
  if (kind === "stat") {
    const t = line.orderedAt.getTime();
    return t >= lo && t < hi ? [new Date(t)] : [];
  }
  const times = MAR_TIMES[line.frequency];
  const out: Date[] = [];
  // Start from the IST day before `lo`, so a 24:00 dose of that day (00:00 of `lo`'s day) is included.
  let day = istDayStart(istDayKey(new Date(lo - DAY)))!.getTime();
  for (; day < hi; day += DAY) {
    for (const minute of times) {
      const t = day + minute * MIN;
      if (t >= lo && t < hi) out.push(new Date(t));
    }
  }
  return out.sort((a, b) => a.getTime() - b.getTime());
}

/** Is `dueAt` exactly one of the line's due times? */
export function isDueTime(line: MarLineInput, stay: MarStay, stoppedAt: Date | null, dueAt: Date): boolean {
  return dueTimes(line, stay, stoppedAt, dueAt, new Date(dueAt.getTime() + 1)).some((d) => d.getTime() === dueAt.getTime());
}

export type DoseState = DoseOutcome | "upcoming" | "due" | "overdue" | "not_recorded";

export const DOSE_STATE_LABEL: Record<DoseState, string> = {
  given: "Given",
  held: "Held",
  refused: "Refused",
  missed: "Missed",
  upcoming: "Upcoming",
  due: "Due",
  overdue: "Overdue",
  not_recorded: "Not recorded",
};

/**
 * A scheduled dose at `now`: its record's outcome, else
 *  - upcoming: more than RECORD_EARLY_MIN before the due time (not yet recordable);
 *  - due: from then until OVERDUE_AFTER_MIN after it;
 *  - overdue: from then, for OVERDUE_FLAG_HOURS;
 *  - not recorded: older still.
 */
export function doseState(dueAt: Date, outcome: DoseOutcome | null | undefined, now: Date): DoseState {
  if (outcome) return outcome;
  const t = now.getTime() - dueAt.getTime();
  if (t < -RECORD_EARLY_MIN * MIN) return "upcoming";
  if (t < OVERDUE_AFTER_MIN * MIN) return "due";
  if (t < OVERDUE_FLAG_HOURS * HOUR) return "overdue";
  return "not_recorded";
}

/**
 * The doses listed on today's chart from the day before or after it (owner, 29 Nov 2026):
 * those due now, from up to RECORD_EARLY_MIN ahead to OVERDUE_AFTER_MIN past. So a dose due
 * at 11:30 pm stays in front of the nurse after midnight until it is an hour late (it then
 * joins the overdue list), and a 12:00 am dose shows from 11:00 pm. None on any other day.
 */
export function adjacentDueTimes(line: MarLineInput, stay: MarStay, stoppedAt: Date | null, day: string, now: Date): Date[] {
  const start = istDayStart(day);
  if (!start || day !== istDayKey(now)) return [];
  const end = start.getTime() + DAY;
  const from = new Date(now.getTime() - OVERDUE_AFTER_MIN * MIN + 1);
  const to = new Date(now.getTime() + RECORD_EARLY_MIN * MIN + 1);
  return dueTimes(line, stay, stoppedAt, from, to).filter((t) => t.getTime() < start.getTime() || t.getTime() >= end);
}

/**
 * A scheduled dose recorded more than OVERDUE_FLAG_HOURS after it was due (owner, 29 Nov 2026):
 * still recordable for the rest of the stay, but only with a note saying why it is recorded now.
 */
export function lateRecord(dueAt: Date | null, now: Date): boolean {
  return dueAt !== null && now.getTime() - dueAt.getTime() >= OVERDUE_FLAG_HOURS * HOUR;
}

/** Can a dose in this state be recorded now? Any dose not recorded yet, from an hour before it is due. */
export function recordable(state: DoseState): boolean {
  return state === "due" || state === "overdue" || state === "not_recorded";
}

/** A date-time typed in a datetime-local box ("2026-11-28T14:05"), read as IST. */
export function parseIstLocal(raw: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const start = istDayStart(m[1]);
  const [h, mi] = [Number(m[2]), Number(m[3])];
  if (!start || h > 23 || mi > 59) return null;
  return new Date(start.getTime() + (h * 60 + mi) * MIN);
}

/** An instant as a datetime-local value in IST ("2026-11-28T14:05"). */
export function istLocalValue(d: Date): string {
  const t = new Date(d.getTime() + IST_OFFSET_MS);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${istDayKey(d)}T${two(t.getUTCHours())}:${two(t.getUTCMinutes())}`;
}

export type DoseInput = {
  /** The due time answered (ISO), or "" for a dose given when required. */
  dueAt: string;
  outcome: string;
  /** The time given, as typed (datetime-local, IST). */
  administeredAt: string;
  reason: string;
  note: string;
};

export type CheckedDose = {
  dueAt: Date | null;
  outcome: DoseOutcome;
  administeredAt: Date | null;
  reason: string | null;
  note: string | null;
};

/**
 * The dose a form posts, checked against the line, the stay and the clock.
 * The same rules the CHECKs hold, plus those only the clock and the schedule
 * know. Returns the row to write, or the message to show.
 */
export function checkDose(
  input: DoseInput,
  line: MarLineInput,
  stay: MarStay,
  stoppedAt: Date | null,
  now: Date,
): { ok: true; value: CheckedDose } | { ok: false; error: string } {
  const outcome = input.outcome as DoseOutcome;
  if (!DOSE_OUTCOMES.includes(outcome)) return { ok: false, error: "Choose what happened: given, held, refused or missed." };
  const note = input.note.trim();
  if (note.length > NOTE_MAX) return { ok: false, error: `Keep the note to ${NOTE_MAX} characters.` };
  const kind = marKind(line.frequency);

  let dueAt: Date | null = null;
  if (kind === "prn") {
    if (input.dueAt.trim() !== "") return { ok: false, error: "This medicine has no set times. Record the dose when it is given." };
    if (outcome !== "given") return { ok: false, error: "A dose given when required is recorded once it is given." };
  } else {
    const t = new Date(input.dueAt);
    if (!input.dueAt || Number.isNaN(t.getTime()) || !isDueTime(line, stay, stoppedAt, t))
      return { ok: false, error: "That dose is not on this medicine's chart. Reload the chart and record it again." };
    if (!recordable(doseState(t, null, now)))
      return { ok: false, error: `That dose is not due yet. It can be recorded from ${RECORD_EARLY_MIN} minutes before its time.` };
    dueAt = t;
  }
  if (lateRecord(dueAt, now) && note.length < REASON_MIN)
    return {
      ok: false,
      error: `This dose was due more than ${OVERDUE_FLAG_HOURS} hours ago. Add a note saying why it is recorded now (${REASON_MIN} to ${NOTE_MAX} characters).`,
    };

  if (outcome !== "given") {
    const reason = input.reason.trim();
    if (reason.length < REASON_MIN || reason.length > REASON_MAX)
      return { ok: false, error: `Say why the dose was ${OUTCOME_LABEL[outcome].toLowerCase()} (${REASON_MIN} to ${REASON_MAX} characters).` };
    return { ok: true, value: { dueAt, outcome, administeredAt: null, reason, note: note || null } };
  }

  const at = parseIstLocal(input.administeredAt);
  if (!at) return { ok: false, error: "Enter the date and time the dose was given." };
  if (at.getTime() > now.getTime() + CLOCK_SKEW_MIN * MIN) return { ok: false, error: "The time given cannot be in the future." };
  // Never before the order (a STAT dose is due at its order), nor more than RECORD_EARLY_MIN before the due time.
  const earliest = dueAt
    ? Math.max(dueAt.getTime() - RECORD_EARLY_MIN * MIN, stay.admittedAt.getTime(), line.orderedAt.getTime())
    : line.orderedAt.getTime();
  // Compared to the minute: the box holds whole minutes, the order its exact time.
  if (at.getTime() < Math.floor(earliest / MIN) * MIN)
    return {
      ok: false,
      error:
        dueAt && dueAt.getTime() - RECORD_EARLY_MIN * MIN >= line.orderedAt.getTime()
          ? `The time given is too early for this dose (from ${RECORD_EARLY_MIN} minutes before it was due).`
          : "The time given is before the medicine was ordered.",
    };
  // Never at or after a stop or the discharge: a dose left unrecorded before a stop is still
  // recorded, but as given before the stop. A scheduled or STAT dose due within its course may be
  // given after the course's end (its last dose a little late); a dose when required may not.
  const end = dueAt
    ? ([stoppedAt, stay.dischargedAt].filter((d): d is Date => d !== null).sort((x, y) => x.getTime() - y.getTime())[0] ?? null)
    : lineEnd(line, stay, stoppedAt);
  if (end && at.getTime() >= end.getTime()) return { ok: false, error: "This medicine had ended or been stopped by then." };
  return { ok: true, value: { dueAt, outcome, administeredAt: at, reason: null, note: note || null } };
}

/** A stop's reason, checked. */
export function checkStopReason(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const reason = raw.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX)
    return { ok: false, error: `Give the reason for stopping (${REASON_MIN} to ${REASON_MAX} characters).` };
  return { ok: true, value: reason };
}
