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
 *
 * Server-compatible (no "use client", no hooks): the coding picker's live
 * tray (coding-picker.tsx) draws its codes with the same Code and badge.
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
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-chip border border-line-2 bg-surface-3 px-[6px] py-[2px] font-mono text-caption font-semibold tnum text-ink-2",
        className
      )}
    >
      {children}
    </span>
  );
}

/**
 * Primary carries the weight; a secondary code is supporting detail. `aligned` gives both words one width, so
 * the codes after them start on one line down a list (the coding screen's Assigned Codes and Selected tray).
 */
export function DiagnosisTypeBadge({ type, aligned = false }: { type: DiagnosisType; aligned?: boolean }) {
  const width = aligned ? "min-w-[74px] justify-center" : undefined;
  return type === "primary" ? (
    <Badge tone="done" className={width}>
      Primary
    </Badge>
  ) : (
    <Badge tone="neutral" className={width}>
      Secondary
    </Badge>
  );
}

/**
 * One ICD-10 code as a coder reads it (UI-20): the code, its title in full (it wraps, never cut short) and its
 * chapter in grey under the title, where a chapter column used to take the title's room. From 640px the code
 * sits in one fixed-width chip, so a list of titles starts on one line; on a phone the code sits above its title.
 */
export function IcdCodeLine({
  code,
  title,
  chapter,
  emphasis = false,
  className,
}: {
  code: string;
  title: string;
  chapter?: string | null;
  /** The body size for the title (the assigned codes of a coded case); the list's label size otherwise. */
  emphasis?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("flex min-w-0 flex-col items-start gap-[4px] sm:flex-row sm:gap-[10px]", className)}>
      <Code className="sm:min-w-[76px] sm:justify-center">{code}</Code>
      <span className="min-w-0">
        <span className={cn("block text-ink", emphasis ? "text-body" : "text-label")}>{title}</span>
        {chapter && <span className="mt-[2px] block text-caption text-ink-3">{chapter}</span>}
      </span>
    </span>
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
 * ("Discharge summary: still to be obtained"), which is also the tooltip. One line each from 860px of a list's
 * card; in a narrower card at most two lines where the column needs it, the icon beside the first: three words
 * keep their first two together ("No signed / note", not one word a line), which the column's own heading
 * ("Case Sheet", about 75px) already pays for; two words ("Not coded") stay whole from 690px of card, about 15px
 * more, and may take a line each only below that (the 679px card of a 1024 window with the rail kept open).
 */
function Part({ part, state }: { part: CaseSheetPart; state: PartState }) {
  const Icon = PART_ICON[state];
  const sentence = partSentence(part, state);
  const words = CASE_SHEET_WORDS[part][state].split(" ");
  return (
    <span
      data-case-sheet-part={part}
      data-state={state}
      title={sentence}
      className={cn(
        "inline-flex items-start gap-[4px] whitespace-nowrap text-caption @max-[860px]:whitespace-normal",
        state === "done" ? "text-ink-2" : state === "missing" ? "font-medium text-warn" : "text-ink-3"
      )}
    >
      <Icon aria-hidden size={13} strokeWidth={2.25} className={cn("mt-[2px] shrink-0", PART_ICON_TONE[state])} />
      {/* The same words as CASE_SHEET_WORDS (the text is unchanged); only where a line may break differs. */}
      <span aria-hidden>
        {words.length > 2 ? (
          <>
            <span className="whitespace-nowrap">{`${words[0]} ${words[1]}`}</span> {words.slice(2).join(" ")}
          </>
        ) : (
          // Two words stay whole from 690px of card (a 768 tablet, 1152 with the rail open), where there is room.
          <span className="@min-[690px]:whitespace-nowrap">{words.join(" ")}</span>
        )}
      </span>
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
