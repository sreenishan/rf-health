import { History } from "lucide-react";
import { ACTION_LABEL, ENTITY_LABEL, type AuditEntry } from "@/lib/audit";
import { fmtDateTime } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";

const ACTION_TONE: Record<string, Tone> = {
  updated: "info",
  rescheduled: "info",
  addendum: "done",
  voided: "critical",
  closed: "warn",
  reversed: "warn",
  transferred: "info",
  consultant_changed: "info",
  corrected: "info",
  amended: "warn",
};

/**
 * A record's change history: each correction with who made it, when, why, and
 * every field's old and new value. Newest first.
 */
export function AuditTrail({
  entries,
  empty = "No changes have been recorded.",
  showEntity = true,
}: {
  entries: AuditEntry[];
  empty?: string;
  showEntity?: boolean;
}) {
  if (entries.length === 0) {
    return (
      <p className="flex items-center gap-[10px] px-[20px] py-[24px] text-[13px] text-ink-3">
        <History size={16} strokeWidth={1.75} />
        {empty}
      </p>
    );
  }
  return (
    <ol className="divide-y divide-line">
      {entries.map((e) => (
        <li key={e.id} className="px-[20px] py-[14px]">
          <div className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px]">
            <Badge tone={ACTION_TONE[e.action] ?? "neutral"}>{ACTION_LABEL[e.action] ?? e.action}</Badge>
            {showEntity && <span className="text-[12.5px] font-medium text-ink-2">{ENTITY_LABEL[e.entity] ?? e.entity}</span>}
            <span className="text-[12.5px] text-ink-3">
              {fmtDateTime(e.at)} · {e.userName ?? "Unknown user"}
            </span>
          </div>
          <p className="mt-[6px] text-[13.5px] text-ink">{e.summary}</p>
          {e.reason && <p className="mt-[2px] text-[12.5px] text-ink-3">Reason: {e.reason}</p>}
          {e.changes.length > 0 && (
            <dl className="mt-[8px] grid gap-[4px] rounded-[8px] border border-line bg-surface-3 px-[12px] py-[8px] text-[12.5px]">
              {e.changes.map((c, i) => (
                <div key={i} className="grid grid-cols-[120px_1fr] gap-[8px] sm:grid-cols-[140px_1fr]">
                  <dt className="text-ink-3">{c.field}</dt>
                  <dd className="min-w-0 break-words">
                    <span className="text-ink-3 line-through decoration-ink-3/50">{c.from ?? "empty"}</span>
                    <span className="mx-[6px] text-ink-3">to</span>
                    <span className="font-medium text-ink">{c.to ?? "empty"}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </li>
      ))}
    </ol>
  );
}
