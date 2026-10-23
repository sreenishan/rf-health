import type { Vitals } from "@/lib/db";
import { recordedByText, recorderName } from "@/lib/recorded-by";
import { fmtDate, fmtTime } from "@/lib/utils";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { StatusPill } from "@/components/ui/badge";
import { vitalsReadings } from "../../doctor/_lib/vitals";

/**
 * The five observations a nurse records, in the order they are actually taken.
 * Shared between OPD triage and the ward chart so a reading looks and reads the
 * same wherever it was captured. Every column is free text — "148/92 (left arm)"
 * is a thing nurses write, and the demo must not fight them over it.
 *
 * The unit lives in the label rather than as a hint under the control: it tells
 * the nurse what is expected before they type instead of after, and it keeps the
 * row on one line.
 *
 * An empty box looks empty (UI-03): no example reading inside it, which an eye
 * running down the form would take for a recorded value. BP's format and the
 * optional fields are said in the hint under the box instead.
 *
 * Phones open a number pad for the single figures (inputMode); BP keeps the
 * full keyboard, because the slash in 120/80 is not on a numeric pad.
 *
 * `span` is the 12-column width of each field: 2 puts the whole set on one row
 * on a full-width form, 4 breaks it into rows of three inside a half-width panel.
 */
export function VitalsFields({ span = 2 }: { span?: number }) {
  return (
    <FieldGrid>
      <Field label="BP · mmHg" required span={span} hint="systolic / diastolic">
        <Input name="bp" autoComplete="off" required />
      </Field>
      <Field label="Pulse · /min" required span={span}>
        <Input name="pulse" inputMode="numeric" autoComplete="off" required />
      </Field>
      <Field label="Temp · °F" span={span} hint="Optional">
        <Input name="temp" inputMode="decimal" autoComplete="off" />
      </Field>
      <Field label="SpO₂ · %" span={span} hint="Optional">
        <Input name="spo2" inputMode="numeric" autoComplete="off" />
      </Field>
      <Field label="Weight · kg" span={span} hint="Optional">
        <Input name="weight" inputMode="decimal" autoComplete="off" />
      </Field>
    </FieldGrid>
  );
}

/**
 * Read-only chart of past readings, newest first. Date and time split into two
 * columns so a run of readings on the same day reads as a run, and the figures
 * sit in tabular columns a nurse can compare straight down. The last column
 * names who recorded each set (`recorders`: login names by id, from
 * `recorderNames` in @/lib/signers).
 *
 * D-45 (owner decision A, clinically confirmed): a temperature of 100.4 °F or
 * more says "Fever" and an SpO₂ under 94% says "Low SpO₂" beside the figure,
 * as words on the critical pill, never by colour alone. The rule is the
 * vitals gauge's own (`vitalsReadings` in doctor/_lib/vitals.tsx, which also
 * reads a value typed with its unit, "101.4 °F"), so the history and the
 * gauge never disagree about a reading.
 */
export function VitalsTable({ rows, recorders }: { rows: Vitals[]; recorders: ReadonlyMap<number, string> }) {
  return (
    <Table>
      <THead>
        <TR>
          <TH className="w-[104px]">Date</TH>
          <TH className="w-[86px]">Time</TH>
          <TH className="w-[104px]">BP</TH>
          <TH className="w-[86px]">Pulse</TH>
          <TH className="w-[86px]">Temp</TH>
          <TH className="w-[86px]">SpO₂</TH>
          <TH className="w-[86px]">Weight</TH>
          <TH>Recorded by</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((v) => {
          // The gauge's flags for this reading: "Fever" comes only from Temp, "Low" only from SpO₂.
          const flags = vitalsReadings(v).map((r) => r.flag);
          return (
            <TR key={v.id}>
              <TD className="tnum whitespace-nowrap text-ink-2">{fmtDate(v.recordedAt)}</TD>
              <TD className="tnum whitespace-nowrap text-ink-2">
                <time dateTime={v.recordedAt.toISOString()}>{fmtTime(v.recordedAt)}</time>
              </TD>
              <TD className="tnum font-medium">{v.bp ?? "–"}</TD>
              <TD className="tnum">{v.pulse ?? "–"}</TD>
              <TD className="tnum">
                <Flagged value={v.temp} flag={flags.includes("Fever") ? "Fever" : null} />
              </TD>
              <TD className="tnum">
                <Flagged value={v.spo2} flag={flags.includes("Low") ? "Low SpO₂" : null} />
              </TD>
              <TD className="tnum text-ink-2">{v.weight ?? "–"}</TD>
              <TD className="whitespace-nowrap text-[12px] text-ink-2">
                {recordedByText(recorderName(recorders, v.recordedBy))}
              </TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

/**
 * A history figure and, when the reading is flagged, its flag word beside it
 * (wrapping under it in a narrow column). An empty value keeps the en dash.
 */
function Flagged({ value, flag }: { value: string | null; flag: string | null }) {
  if (!flag) return <>{value ?? "–"}</>;
  return (
    <span data-vitals-flag={flag} className="inline-flex flex-wrap items-center gap-x-[6px] gap-y-[2px]">
      <span className="font-semibold text-critical">{value}</span>
      <StatusPill tone="critical">{flag}</StatusPill>
    </span>
  );
}

/** One-line form of a reading for a queue row: "120/80 · 78 · 98.6 · 98". */
export function vitalsSummary(v: Vitals | undefined): string {
  if (!v) return "";
  return [v.bp, v.pulse, v.temp, v.spo2].filter(Boolean).join(" · ");
}
