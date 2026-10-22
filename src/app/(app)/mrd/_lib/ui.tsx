import * as React from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { RailList, RailRow, type RailTone } from "@/components/ui/rail-list";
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
 *
 * The rail's label/value rows are the shared RailList and RailRow
 * (src/components/ui/rail-list.tsx, WAVE-PLAN section 12).
 */

/** The code itself: an identifier, set in the mono face so a column of them aligns. */
export function Code({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-chip border border-line-2 bg-surface-3 px-[6px] py-[2px] font-mono text-[12px] font-semibold leading-[16px] tnum text-ink-2",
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
        "inline-flex items-center gap-[4px] whitespace-nowrap text-[11px] leading-none",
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
          "h-[6px] w-[6px] shrink-0 rounded-full",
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
    <span className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px]">
      <Part label="Note" state={sheet.signedNote ? "done" : "missing"} />
      <Part
        label="Summary"
        state={!sheet.summaryApplicable ? "na" : sheet.dischargeSummary ? "done" : "missing"}
      />
      <Part label="Coded" state={sheet.coded ? "done" : "missing"} />
    </span>
  );
}

/** A part's value colour on the rail: work still to do is amber, a part that does not apply recedes. */
const RAIL_TONE: Record<PartState, RailTone> = { done: "default", missing: "warn", na: "muted" };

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
    <RailList>
      {rows.map((r) => (
        <RailRow
          key={r.label}
          label={
            <span className="inline-flex items-center gap-[6px]">
              <span
                className={cn(
                  "h-[6px] w-[6px] shrink-0 rounded-full",
                  r.state === "done" ? "bg-ok" : r.state === "missing" ? "bg-warn" : "bg-line-2"
                )}
              />
              {r.label}
            </span>
          }
          value={r.note}
          tone={RAIL_TONE[r.state]}
        />
      ))}
    </RailList>
  );
}
