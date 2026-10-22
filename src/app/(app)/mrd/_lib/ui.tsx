import * as React from "react";
import { Check, CircleDashed, Minus, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { RailList, RailRow, type RailTone } from "@/components/ui/rail-list";
import type { CaseSheet, DiagnosisType } from "./data";
import {
  CASE_SHEET_PART_NAME,
  CASE_SHEET_WORDS,
  caseSheetParts,
  partSentence,
  type CaseSheetPart,
  type PartState,
} from "./case-sheet";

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
export function Code({
  children,
  className,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  /** The code's title as a tooltip, where the title itself is not printed beside it. */
  title?: string;
}) {
  return (
    <span
      title={title}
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

/**
 * Each state's shape (UI-39): a tick for a part on file, a dashed ring for one still to be obtained, a dash
 * for one that does not apply. Decorative: the words beside it always say the state too.
 */
const PART_ICON: Record<PartState, LucideIcon> = { done: Check, missing: CircleDashed, na: Minus };
const PART_ICON_TONE: Record<PartState, string> = { done: "text-ok", missing: "text-warn", na: "text-ink-3" };

/**
 * One part of the mark: its icon and its own words for each state, so present and missing never differ by
 * colour alone (UI-39). The short words are for the eye; a screen reader hears the full sentence instead
 * ("Discharge summary: still to be obtained"), which is also the tooltip.
 */
function Part({ part, state }: { part: CaseSheetPart; state: PartState }) {
  const Icon = PART_ICON[state];
  const sentence = partSentence(part, state);
  return (
    <span
      data-case-sheet-part={part}
      data-state={state}
      title={sentence}
      className={cn(
        "inline-flex items-center gap-[4px] whitespace-nowrap text-[12px] leading-[16px]",
        state === "done" ? "text-ink-2" : state === "missing" ? "font-medium text-warn" : "text-ink-3"
      )}
    >
      <Icon aria-hidden size={13} strokeWidth={2.25} className={cn("shrink-0", PART_ICON_TONE[state])} />
      <span aria-hidden>{CASE_SHEET_WORDS[part][state]}</span>
      <span className="sr-only">{sentence}</span>
    </span>
  );
}

/**
 * The three parts of a case sheet an MRD department chases: a signed clinical
 * note, a discharge summary, and the coding. Shown as one mark rather than
 * three columns, so a register of a hundred records can still be scanned.
 * Each part carries an icon and its own words (UI-39, mrd/_lib/case-sheet.ts):
 * "Note" or "No signed note"; "Summary", "No summary" or "Summary n/a";
 * "Coded" or "Not coded".
 */
export function CaseSheetMark({ sheet }: { sheet: CaseSheet }) {
  const parts = caseSheetParts(sheet);
  return (
    <span data-case-sheet className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px]">
      <Part part="note" state={parts.note} />
      <Part part="summary" state={parts.summary} />
      <Part part="coded" state={parts.coded} />
    </span>
  );
}

/** A part's value colour on the rail: work still to do is amber, a part that does not apply recedes. */
const RAIL_TONE: Record<PartState, RailTone> = { done: "default", missing: "warn", na: "muted" };

/** The same three parts written out, for the rail on a single record. */
export function CaseSheetList({ sheet }: { sheet: CaseSheet }) {
  const parts = caseSheetParts(sheet);
  const rows: { label: string; note: string; state: PartState }[] = [
    {
      label: CASE_SHEET_PART_NAME.note,
      note: sheet.signedNote ? "On file" : "Not signed",
      state: parts.note,
    },
    {
      label: CASE_SHEET_PART_NAME.summary,
      note: !sheet.summaryApplicable
        ? "Outpatient, none required"
        : sheet.dischargeSummary
          ? "On file"
          : "Not authored",
      state: parts.summary,
    },
    {
      label: CASE_SHEET_PART_NAME.coded,
      note: sheet.coded ? "Coded" : "Not coded",
      state: parts.coded,
    },
  ];

  return (
    <RailList data-case-sheet-list>
      {rows.map((r) => {
        // The part's shape (UI-39) in place of the old 6px dot; the value says the state in words.
        const Icon = PART_ICON[r.state];
        return (
          <RailRow
            key={r.label}
            label={
              <span className="inline-flex items-center gap-[6px]">
                <Icon aria-hidden size={13} strokeWidth={2.25} className={cn("shrink-0", PART_ICON_TONE[r.state])} />
                {r.label}
              </span>
            }
            value={r.note}
            tone={RAIL_TONE[r.state]}
          />
        );
      })}
    </RailList>
  );
}
