import * as React from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import type { CaseSheet, DiagnosisType } from "./data";

/**
 * Medical-records visual pieces.
 *
 * Two things this department needs that no other screen does: an ICD code set
 * so it reads as an identifier rather than prose, and a three-part completeness
 * mark that says at a glance whether a case sheet can be filed.
 *
 * A missing part of a case sheet is amber, never red: it is work still to do,
 * not a clinical or financial failure. Red in this application means rejected
 * or disallowed, and a case sheet is neither.
 */

/** The code itself — an identifier, set tabular so a column of them aligns. */
export function Code({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "tnum inline-block rounded border border-line-2 bg-surface-3 px-1.5 py-[2px] text-[11.5px] font-semibold leading-none text-ink-2",
        className
      )}
    >
      {children}
    </span>
  );
}

/** Primary carries the weight; a secondary code is supporting detail. */
export function DiagnosisTypeBadge({ type }: { type: DiagnosisType }) {
  return type === "primary" ? (
    <Badge tone="done">Primary</Badge>
  ) : (
    <Badge tone="neutral">Secondary</Badge>
  );
}

type PartState = "done" | "missing" | "na";

function Part({ label, state }: { label: string; state: PartState }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap text-[11px] leading-none",
        state === "done" ? "text-ink-2" : state === "missing" ? "font-medium text-warn" : "text-ink-3"
      )}
      title={
        state === "done"
          ? `${label}: on file`
          : state === "missing"
            ? `${label}: still to be obtained`
            : `${label}: not applicable to this episode`
      }
    >
      <span
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full",
          state === "done" ? "bg-ok" : state === "missing" ? "bg-warn" : "bg-line-2"
        )}
      />
      {label}
    </span>
  );
}

/**
 * The three parts of a case sheet an MRD department chases: a signed clinical
 * note, a discharge summary, and the coding. Shown as one mark rather than
 * three columns, so a register of a hundred records can still be scanned.
 */
export function CaseSheetMark({ sheet }: { sheet: CaseSheet }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <Part label="Note" state={sheet.signedNote ? "done" : "missing"} />
      <Part
        label="Summary"
        state={!sheet.summaryApplicable ? "na" : sheet.dischargeSummary ? "done" : "missing"}
      />
      <Part label="Coded" state={sheet.coded ? "done" : "missing"} />
    </span>
  );
}

/** The same three parts written out, for the rail on a single record. */
export function CaseSheetList({ sheet }: { sheet: CaseSheet }) {
  const rows: { label: string; note: string; state: PartState }[] = [
    {
      label: "Signed clinical note",
      note: sheet.signedNote ? "On file" : "Not signed",
      state: sheet.signedNote ? "done" : "missing",
    },
    {
      label: "Discharge summary",
      note: !sheet.summaryApplicable
        ? "Outpatient, none required"
        : sheet.dischargeSummary
          ? "On file"
          : "Not authored",
      state: !sheet.summaryApplicable ? "na" : sheet.dischargeSummary ? "done" : "missing",
    },
    {
      label: "ICD-10 coding",
      note: sheet.coded ? "Coded" : "Not coded",
      state: sheet.coded ? "done" : "missing",
    },
  ];

  return (
    <dl className="divide-y divide-line">
      {rows.map((r) => (
        <div key={r.label} className="flex items-baseline justify-between gap-3 py-[6px]">
          <dt className="flex items-center gap-1.5 text-[12px] leading-snug text-ink-3">
            <span
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                r.state === "done" ? "bg-ok" : r.state === "missing" ? "bg-warn" : "bg-line-2"
              )}
            />
            {r.label}
          </dt>
          <dd
            className={cn(
              "min-w-0 text-right text-[12px] font-medium leading-snug",
              r.state === "missing" ? "text-warn" : r.state === "na" ? "text-ink-3" : "text-ink"
            )}
          >
            {r.note}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Label/value line for the reference cards in the right rail. */
export function RailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[6px] text-[12px] leading-snug">
      <dt className="shrink-0 text-ink-3">{label}</dt>
      <dd className="tnum min-w-0 text-right font-medium text-ink">{value}</dd>
    </div>
  );
}

export function RailList({ children }: { children: React.ReactNode }) {
  return <dl className="divide-y divide-line">{children}</dl>;
}
