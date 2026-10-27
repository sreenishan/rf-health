import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * twMerge taught the design tokens in globals.css. Without this it reads
 * text-kpi, text-label and the other size tokens as text COLOURS, so
 * cn("text-kpi", "text-ink") silently dropped the size.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      spacing: ["gutter", "gutter-sm", "stack", "section"],
      borderRadius: ["card", "control", "chip"],
    },
    classGroups: {
      "font-size": [
        {
          text: [
            "page-title",
            "section-title",
            "card-title",
            "kpi",
            "kpi-sm",
            "body",
            "body-sm",
            "label",
            "caption",
            "micro",
          ],
        },
      ],
      shadow: [{ shadow: ["card", "pop", "card-hover", "control", "field", "overlay"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/* ── Dates, times and durations (UI-08) ──────────────────────────────────── */

/**
 * Month names as every screen and print shows them: a fixed three-letter table
 * (UI-08). The en-IN locale prints "Sept", which made date columns ragged
 * beside "Oct"; the table also keeps a date from depending on the server's
 * locale data. Same order as Date#getMonth().
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "09 Aug": the day (two digits) and the month, without the year. */
function dayMonth(d: Date): string {
  return `${String(d.getDate()).padStart(2, "0")} ${MONTHS[d.getMonth()]}`;
}

/** Midnight at the start of the local day `d` falls on, as a time value. */
function dayStart(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** 09 Aug 2026 */
export function fmtDate(d: Date | null | undefined): string {
  if (!d) return "–";
  return `${dayMonth(d)} ${d.getFullYear()}`;
}

/** 09 Aug 2026, 4:35 pm */
export function fmtDateTime(d: Date | null | undefined): string {
  if (!d) return "–";
  return `${fmtDate(d)}, ${fmtTime(d)}`;
}

/** 4:35 pm */
export function fmtTime(d: Date | null | undefined): string {
  if (!d) return "–";
  return d
    .toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase();
}

/**
 * When something happened, dated unless it was today (UI-08): "4:35 pm" today,
 * "Yesterday, 4:35 pm", "13 Oct, 7:15 am" earlier this year, and
 * "28 Dec 2025, 7:15 am" in another year. For every "last", "booked" and
 * "ordered" stamp, so a reading six days old never reads as this morning's.
 * `now` is the caller's clock (a page's one `new Date()`), so every stamp on a
 * screen is read against the same moment. A time later than `now` is dated
 * the same way ("Tomorrow" is never said).
 */
export function fmtWhen(d: Date | null | undefined, now: Date = new Date()): string {
  if (!d) return "–";
  const time = fmtTime(d);
  const day = dayStart(d);
  if (day === dayStart(now)) return time;
  if (day === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()) return `Yesterday, ${time}`;
  return d.getFullYear() === now.getFullYear()
    ? `${dayMonth(d)}, ${time}`
    : `${dayMonth(d)} ${d.getFullYear()}, ${time}`;
}

/**
 * A length of time in whole minutes, in the two units that matter (UI-08):
 * "18 min", "5 h 05 m", "5 d 19 h" ("5 d" on the whole day). Past a day the
 * minutes are noise. Floors, never rounds up and never goes negative, so it
 * never overstates a wait; a value that is not a number reads "0 min". The
 * one duration format: the same words as the dashboard's duration() (#20).
 * The casualty board and Admission Requests use it (D12); the other local
 * formatters (the lab waitedFor, the header's ago) move to it as their
 * screens are redesigned.
 */
export function fmtElapsed(minutes: number): string {
  const m = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${String(m % 60).padStart(2, "0")} m`;
  const days = Math.floor(h / 24);
  const rest = h % 24;
  return rest ? `${days} d ${rest} h` : `${days} d`;
}

export const SEX_LABEL: Record<string, string> = { M: "Male", F: "Female", O: "Other" };

/**
 * "42 / M": the compact age-sex pair used across every patient header, list
 * and print. Age is kept in whole years, so a baby under a year old is 0;
 * that reads "<1 y / M", never "0 / M" (D-50, UI-49).
 */
export function ageSex(age: number, sex: string): string {
  return `${age < 1 ? "<1 y" : age} / ${sex}`;
}
