import Link from "next/link";
import { AlertOctagon, AlertTriangle, ArrowRight, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AttentionRow } from "../_lib/insights";

/**
 * What needs someone now: one row per kind of signal, critical first, each
 * saying how many and how long and opening the screen where it is dealt with.
 * With nothing to flag, a single calm line says so. No motion: a dot that
 * pulses is a dot people learn to ignore.
 *
 * The header bell reads the same facts but names up to a few items one by
 * one; here they are grouped, with the longest-waiting few behind "Show".
 */
export function AttentionPanel({ rows }: { rows: AttentionRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="mb-[20px] flex items-center gap-[10px] rounded-[12px] border border-ok-border bg-ok-soft px-[16px] py-[11px] text-[13px] text-ok">
        <CheckCircle2 size={16} strokeWidth={2} aria-hidden />
        <span className="font-semibold">All clear.</span>
        <span className="text-ink-2">No critical results, overdue vitals, full wards or beds waiting on housekeeping.</span>
      </p>
    );
  }

  // Counts rows (kinds of issue), not the items inside them, so it says "issue":
  // "1 critical issue" above "2 critical results in the last 48 hours" is not a contradiction.
  const critical = rows.filter((r) => r.severity === "critical").length;
  const followUp = rows.length - critical;
  const issues = (n: number) => (n === 1 ? "issue" : "issues");

  return (
    <section
      aria-labelledby="alerts-title"
      className="mb-[20px] overflow-hidden rounded-[12px] border border-line bg-white shadow-[var(--shadow-card)]"
    >
      <header className="flex flex-wrap items-center gap-x-[10px] gap-y-[2px] border-b border-line px-[20px] py-[12px]">
        <span
          aria-hidden
          className={cn("h-[8px] w-[8px] shrink-0 rounded-full", critical > 0 ? "bg-critical" : "bg-warn")}
        />
        <h2 id="alerts-title" className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
          Needs Attention
        </h2>
        <span className="text-[12.5px] text-ink-3">
          {critical > 0 && (
            <span className="font-semibold text-critical">
              {critical} critical {issues(critical)}
            </span>
          )}
          {critical > 0 && followUp > 0 && " · "}
          {followUp > 0 && `${followUp} ${issues(followUp)} to follow up`}
        </span>
      </header>
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const Icon = r.severity === "critical" ? AlertOctagon : AlertTriangle;
          return (
            <li key={r.key}>
              <Link
                href={r.href}
                className="focus-inset group flex items-start gap-[12px] px-[20px] py-[12px] hover:bg-surface-3"
              >
                <span
                  className={cn(
                    "mt-[1px] flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[8px] border",
                    r.severity === "critical"
                      ? "border-critical-border bg-critical-soft text-critical"
                      : "border-warn-border bg-warn-soft text-warn"
                  )}
                >
                  <Icon size={15} strokeWidth={2} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-[13.5px] font-semibold text-ink">
                    <span className="sr-only">{r.severity === "critical" ? "Critical: " : "Follow up: "}</span>
                    {r.title}
                  </span>
                  <span className="mt-[1px] block break-words text-[12.5px] leading-[18px] text-ink-3">{r.detail}</span>
                  <span className="mt-[4px] block text-[12.5px] font-medium text-accent sm:hidden">{r.verb}</span>
                </span>
                <span className="hidden shrink-0 items-center gap-[4px] pt-[2px] text-[12.5px] font-medium text-accent group-hover:underline sm:inline-flex">
                  {r.verb}
                  <ArrowRight size={13} strokeWidth={2} aria-hidden />
                </span>
              </Link>
              {r.more && r.more.length > 0 && (
                <details className="px-[20px] pb-[4px] sm:pb-[12px] sm:pl-[60px]">
                  {/* 44px tall on a phone, so a thumb meant for it does not land on the row link above. */}
                  <summary className="w-fit cursor-pointer rounded-[4px] py-[12px] text-[12.5px] font-medium leading-[20px] text-accent hover:underline sm:py-0">
                    {r.more.length === 1 ? "Show who" : `Show the ${r.more.length} longest`}
                  </summary>
                  <ul className="mt-[6px] space-y-[2px]">
                    {r.more.map((m) => (
                      <li key={m.href}>
                        <Link
                          href={m.href}
                          className="block rounded-[4px] py-[10px] text-[12.5px] text-ink-2 hover:text-accent hover:underline sm:py-[3px]"
                        >
                          {m.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
