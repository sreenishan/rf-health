import type { Vitals } from "@/lib/db";
import { recordedByText, recorderName } from "@/lib/recorded-by";
import { cn, fmtDateTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { FigureValue } from "@/components/ui/stat";
import { isFever, isLowSpo2, type HistoryFlag } from "./vitals-flags";

export { FEVER, LOW_SPO2, spo2Flag, tempFlag, type HistoryFlag } from "./vitals-flags";

/**
 * The nurse's observations, rendered the same way wherever a doctor meets them:
 * inline in the queue so vitals are read before the note is opened, and as an
 * instrument panel on the consultation and ward-round screens.
 *
 * Every reading is free text — "148/92 (left arm)" is a thing nurses write — so
 * the parser never rejects a value. It only splits a leading number away from
 * whatever trails it, which is what lets the figure set large and tabular with
 * its unit riding small alongside.
 */

/** Only append a unit when the nurse typed a bare number — never double it up. */
const BARE = /^[\d./]+$/;
const LEADING_NUMBER = /^([\d./]+)\s*(.*)$/;

function withUnit(value: string | null | undefined, unit: string): string | null {
  const s = value?.trim();
  if (!s) return null;
  return BARE.test(s) ? `${s}${unit}` : s;
}

export function vitalsParts(
  v: Vitals,
  withUnits = true
): { label: string; value: string }[] {
  const u = (unit: string) => (withUnits ? unit : "");
  return (
    [
      { label: "BP", value: withUnit(v.bp, u(" mmHg")) },
      { label: "Pulse", value: withUnit(v.pulse, u("/min")) },
      { label: "Temp", value: withUnit(v.temp, "°F") },
      { label: "SpO₂", value: withUnit(v.spo2, "%") },
      { label: "Weight", value: withUnit(v.weight, u(" kg")) },
    ] as { label: string; value: string | null }[]
  ).filter((p): p is { label: string; value: string } => p.value !== null);
}

/* ── Instrument readings ─────────────────────────────────────────────────── */

export interface Reading {
  label: string;
  /** The figure itself — set large and tabular. */
  value: string;
  /** Whatever rides beside the figure: a unit, or "(left arm)". */
  unit: string;
  /**
   * True when the unit is the one we supplied, false when the nurse typed it.
   * A tight rail can drop the first — the caption already says BP — but never
   * the second, which is the nurse telling the doctor something.
   */
  canonical: boolean;
  /**
   * Only the two thresholds that mean the same thing at any age. A pulse of 118
   * is a red flag in a 56-year-old and unremarkable in a four-year-old, so the
   * rate is never flagged — a paediatrician would be right to distrust the
   * screen if it were.
   */
  flag?: "Fever" | "Low";
}

function reading(
  raw: string | null | undefined,
  label: string,
  unit: string,
  flag?: (n: number) => Reading["flag"]
): Reading | null {
  const s = raw?.trim();
  if (!s) return null;
  if (BARE.test(s)) return { label, value: s, unit, canonical: true, flag: flag?.(Number(s)) };
  const m = LEADING_NUMBER.exec(s);
  if (m) {
    return {
      label,
      value: m[1],
      unit: m[2] || unit,
      canonical: !m[2],
      flag: flag?.(Number(m[1])),
    };
  }
  return { label, value: s, unit: "", canonical: true };
}

export function vitalsReadings(v: Vitals): Reading[] {
  return [
    reading(v.bp, "BP", "mmHg"),
    reading(v.pulse, "Pulse", "/min"),
    // The thresholds are D-45's, shared with every history table (./vitals-flags).
    reading(v.temp, "Temp", "°F", (t) => (isFever(t) ? "Fever" : undefined)),
    reading(v.spo2, "SpO₂", "%", (s) => (isLowSpo2(s) ? "Low" : undefined)),
    reading(v.weight, "Weight", "kg"),
  ].filter((r): r is Reading => r !== null);
}

/* ── Renderers ───────────────────────────────────────────────────────────── */

/**
 * The instrument panel. Large tabular figures under micro-captions, divided by
 * hairlines rather than boxed, so five readings scan as one gauge cluster.
 * Sits in a panel body with no padding of its own.
 */
export function VitalsInstrument({
  v,
  empty = "No vitals recorded yet. Nursing records them from the OPD queue.",
  compact = false,
}: {
  v?: Vitals;
  empty?: string;
  /** For a half-width rail, where five gauges have to share ~480px. */
  compact?: boolean;
}) {
  const readings = v ? vitalsReadings(v) : [];
  if (!v || readings.length === 0) {
    return <p className="px-gutter py-[12px] text-label text-ink-3">{empty}</p>;
  }
  // On phones five gauges cannot share 320-390px, so they wrap to rows of
  // three; from sm up they sit in one row, never a ragged wrap: the columns
  // divide whatever width the panel has, so the same five readings read
  // identically in a full-width strip and in a half-width rail.
  const phoneCols = Math.min(readings.length, 3);
  return (
    <div
      className="grid grid-cols-[repeat(var(--vitals-cols-sm),minmax(0,1fr))] sm:grid-cols-[repeat(var(--vitals-cols),minmax(0,1fr))]"
      style={
        {
          "--vitals-cols": readings.length,
          "--vitals-cols-sm": phoneCols,
        } as React.CSSProperties
      }
    >
      {readings.map((r, i) => (
        <div
          key={r.label}
          className={cn(
            "min-w-0 border-line",
            // Hairline dividers: between columns of the phone grid, then
            // between every gauge once they share one row.
            i % phoneCols !== 0 ? "border-l" : i !== 0 && "sm:border-l",
            i >= phoneCols && "border-t sm:border-t-0",
            compact ? "px-[10px] py-[10px]" : "px-gutter py-[14px]"
          )}
        >
          <div className="flex flex-wrap items-center gap-x-[6px]">
            <span className="microlabel">{r.label}</span>
            {r.flag && (
              <span className="text-micro font-semibold uppercase tracking-[0.06em] text-critical">{r.flag}</span>
            )}
          </div>
          <div className="mt-[6px] flex flex-wrap items-baseline gap-x-[4px]">
            <FigureValue value={r.value} size={compact ? "xs" : "md"} tone={r.flag ? "critical" : "default"} />
            {r.unit && !(compact && r.canonical) && (
              <span className="text-micro font-medium text-ink-3">{r.unit}</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Kept for callers that predate the instrument panel — same props, same shape. */
export const VitalsStrip = VitalsInstrument;

/**
 * When the reading was taken and who took it, for a panel header:
 * "14 Oct 2026, 10:42 · Recorded by Sr. Mary Thomas" (or "Recorder not
 * recorded" on a reading from before recorders were kept). `recorders` maps
 * login ids to names (`recorderNames` in @/lib/signers).
 */
export function vitalsTakenAt(v: Vitals | undefined, recorders: ReadonlyMap<number, string>): string {
  if (!v) return "Not yet recorded";
  return `${fmtDateTime(v.recordedAt)} · ${recordedByText(recorderName(recorders, v.recordedBy))}`;
}

/**
 * One cell of a vitals history table (D-45): the reading as the nurse recorded
 * it, then its flag as a word ("Fever", "Low SpO₂") on a critical pill, never
 * colour alone. Every vitals history renders its Temp and SpO₂ cells through
 * this, with `tempFlag` / `spo2Flag` (./vitals-flags), so the history flags
 * exactly what the gauge flags.
 *
 *   <TD><HistoryReading value={v.temp} flag={tempFlag(v.temp)} /></TD>
 */
export function HistoryReading({ value, flag }: { value: string | null | undefined; flag?: HistoryFlag | null }) {
  const shown = value?.trim() || "–";
  if (!flag) return <span className="tnum">{shown}</span>;
  return (
    <span data-vitals-flag={flag} className="inline-flex flex-wrap items-center gap-x-[6px] gap-y-[2px]">
      <span className="tnum font-semibold text-critical">{shown}</span>
      <Badge tone="critical">{flag}</Badge>
    </span>
  );
}

/**
 * Compact one-line form for a queue row. Three readings keep the row at its
 * 40px rhythm; a fourth earns its place only by being out of range, which is
 * exactly when a doctor scanning the queue needs to see it.
 */
const QUEUE_READINGS = new Set(["BP", "Pulse", "Temp"]);

export function VitalsInline({ v }: { v?: Vitals }) {
  const readings = v ? vitalsReadings(v).filter((r) => QUEUE_READINGS.has(r.label) || r.flag) : [];
  if (readings.length === 0) {
    return <span className="text-[12px] text-ink-3">Awaiting vitals</span>;
  }
  return (
    <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      {readings.map((r) => (
        <span key={r.label} className="whitespace-nowrap">
          <span className="microlabel mr-1">{r.label}</span>
          <span
            className={cn(
              "tnum text-[12.5px] font-medium leading-tight",
              r.flag ? "text-critical" : "text-ink"
            )}
          >
            {r.value}
          </span>
          {r.flag && (
            <span className="ml-1 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-critical">
              {r.flag}
            </span>
          )}
        </span>
      ))}
    </span>
  );
}

/** Newest vitals row per encounter, from a flat result set. */
export function latestByEncounter(rows: Vitals[]): Map<number, Vitals> {
  const out = new Map<number, Vitals>();
  for (const v of rows) {
    const cur = out.get(v.encounterId);
    if (!cur || v.recordedAt.getTime() > cur.recordedAt.getTime()) out.set(v.encounterId, v);
  }
  return out;
}
