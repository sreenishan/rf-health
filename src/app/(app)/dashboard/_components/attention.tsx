import Link from "next/link";
import { AlertOctagon, AlertTriangle, ArrowRight, CheckCircle2, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AttentionRow } from "../_lib/insights";
import { CardHeader, DashCard, StatusPill } from "./ui";

/**
 * What needs someone now: one row per kind of signal, critical first, each
 * saying how many and how long and opening the screen where it is dealt with.
 * With nothing to flag, a single calm line says so. No motion: a dot that
 * pulses is a dot people learn to ignore.
 *
 * The header bell reads the same facts but names up to a few items one by
 * one; here they are grouped, with the longest-waiting few behind "Show".
 *
 * Critical rows and rows to follow up sit in two labelled groups. Severity is
 * said four ways, never by colour alone: the group heading, the icon's shape
 * (octagon or triangle), a screen-reader prefix, and the colour of the edge
 * bar and icon tile.
 */
export function AttentionPanel({ rows }: { rows: AttentionRow[] }) {
  if (rows.length === 0) {
    return (
      <DashCard as="div" className="flex items-center gap-[12px] px-gutter-sm py-[12px] sm:px-gutter">
        <span
          aria-hidden
          className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-control border border-ok-border bg-ok-soft text-ok"
        >
          <CheckCircle2 size={15} strokeWidth={2} />
        </span>
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-[8px] gap-y-[2px] text-body">
          <span className="font-semibold text-ok">All clear.</span>
          <span className="text-ink-2">No critical results, overdue vitals, full wards or beds waiting on housekeeping.</span>
        </p>
      </DashCard>
    );
  }

  // Counts rows (kinds of issue), not the items inside them, so it says "issue":
  // "1 critical issue" above "2 critical results in the last 48 hours" is not a contradiction.
  const criticalRows = rows.filter((r) => r.severity === "critical");
  const followRows = rows.filter((r) => r.severity !== "critical");
  const critical = criticalRows.length;
  const followUp = followRows.length;
  const issues = (n: number) => (n === 1 ? "issue" : "issues");

  return (
    <DashCard aria-labelledby="alerts-title">
      <CardHeader
        id="alerts-title"
        title="Needs Attention"
        leading={
          <span
            aria-hidden
            className={cn("h-[8px] w-[8px] shrink-0 rounded-full", critical > 0 ? "bg-critical" : "bg-warn")}
          />
        }
        note={
          <span className="inline-flex flex-wrap items-center gap-[6px]">
            {critical > 0 && (
              <StatusPill tone="critical" icon={<AlertOctagon />}>
                {critical} critical {issues(critical)}
              </StatusPill>
            )}
            {followUp > 0 && (
              <StatusPill tone="warn" icon={<AlertTriangle />}>
                {followUp} {issues(followUp)} to follow up
              </StatusPill>
            )}
          </span>
        }
      />
      {critical > 0 && <AttentionGroup id="alerts-critical" heading="Critical" rows={criticalRows} />}
      {followUp > 0 && <AttentionGroup id="alerts-follow-up" heading="To follow up" rows={followRows} />}
    </DashCard>
  );
}

/**
 * One severity group: a quiet caption row ("Critical", "To follow up"), then
 * its signals, so the two kinds read apart even where colour does not.
 */
function AttentionGroup({ id, heading, rows }: { id: string; heading: string; rows: AttentionRow[] }) {
  return (
    <div role="group" aria-labelledby={id} className="border-t border-line first-of-type:border-t-0">
      <h3
        id={id}
        className="microlabel border-b border-line bg-surface-3 px-gutter-sm py-[6px] sm:px-gutter"
      >
        {heading}
      </h3>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <AttentionItem key={r.key} row={r} />
        ))}
      </ul>
    </div>
  );
}

function AttentionItem({ row: r }: { row: AttentionRow }) {
  const isCritical = r.severity === "critical";
  const Icon = isCritical ? AlertOctagon : AlertTriangle;
  return (
    <li className="relative">
      {/* The edge bar: a second, quieter cue beside the icon tile. Decorative. */}
      <span
        aria-hidden
        className={cn("absolute inset-y-0 left-0 w-[3px]", isCritical ? "bg-critical" : "bg-warn")}
      />
      <Link
        href={r.href}
        className="focus-inset group grid grid-cols-[28px_minmax(0,1fr)] items-start gap-x-[12px] px-gutter-sm py-[12px] motion-safe:transition-colors duration-150 hover:bg-surface-3 active:bg-surface-2 sm:grid-cols-[28px_minmax(0,1fr)_auto] sm:px-gutter"
      >
        <span
          className={cn(
            "mt-[1px] flex h-[28px] w-[28px] items-center justify-center rounded-control border",
            isCritical
              ? "border-critical-border bg-critical-soft text-critical"
              : "border-warn-border bg-warn-soft text-warn"
          )}
        >
          <Icon size={15} strokeWidth={2} aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="block break-words text-body font-semibold text-ink">
            <span className="sr-only">{isCritical ? "Critical: " : "Follow up: "}</span>
            {r.title}
          </span>
          <span className="mt-[2px] block break-words text-label text-ink-3 tnum">{r.detail}</span>
          {/* On a phone the action reads under the text; from sm it is its own aligned column. */}
          <span className="mt-[6px] inline-flex items-center gap-[4px] text-label font-medium text-accent sm:hidden">
            {r.verb}
            <ArrowRight size={13} strokeWidth={2} aria-hidden />
          </span>
        </span>
        <span className="hidden min-h-[28px] items-center gap-[4px] justify-self-end whitespace-nowrap text-label font-medium text-accent group-hover:underline sm:inline-flex">
          {r.verb}
          <ArrowRight size={13} strokeWidth={2} aria-hidden className="motion-safe:transition-transform duration-150 group-hover:translate-x-[2px]" />
        </span>
      </Link>
      {r.more && r.more.length > 0 && <MoreList items={r.more} />}
    </li>
  );
}

/**
 * The named items behind a grouped row ("Show the 5 longest"). A native
 * <details>, so it opens from the keyboard and works without script; the
 * chevron turns and the words change to "Hide" while it is open.
 */
function MoreList({ items }: { items: { label: string; href: string }[] }) {
  const one = items.length === 1;
  return (
    <details className="group/more px-gutter-sm pb-[10px] sm:pl-[60px] sm:pr-gutter">
      {/* 44px tall on a phone, so a thumb meant for it does not land on the row link above. */}
      <summary className="inline-flex min-h-[44px] w-fit cursor-pointer list-none items-center gap-[4px] rounded-chip text-label font-medium text-accent hover:underline sm:min-h-[28px] [&::-webkit-details-marker]:hidden">
        <ChevronRight
          size={14}
          strokeWidth={2}
          aria-hidden
          className="motion-safe:transition-transform duration-150 group-open/more:rotate-90"
        />
        <span className="group-open/more:hidden">{one ? "Show who" : `Show the ${items.length} longest`}</span>
        <span className="hidden group-open/more:inline">{one ? "Hide who" : `Hide the ${items.length} longest`}</span>
      </summary>
      <ul className="mt-[4px] divide-y divide-line overflow-clip rounded-control border border-line bg-surface">
        {items.map((m) => (
          <li key={m.href}>
            <Link
              href={m.href}
              className="focus-inset group/item flex min-h-[44px] items-center justify-between gap-[12px] px-[12px] py-[8px] text-label text-ink-2 motion-safe:transition-colors duration-150 hover:bg-surface-3 hover:text-ink sm:min-h-[36px]"
            >
              <span className="min-w-0 break-words tnum">{m.label}</span>
              <ChevronRight
                size={14}
                strokeWidth={2}
                aria-hidden
                className="shrink-0 text-ink-3 group-hover/item:text-accent"
              />
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
