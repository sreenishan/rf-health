import { History } from "lucide-react";
import { ACTION_LABEL, ENTITY_LABEL, type AuditEntry, type Change } from "@/lib/audit";
import { fmtDateTime } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { APPOINTMENT_STATUS, ENCOUNTER_STATUS, LAB_ORDER_STATUS, RADIOLOGY_STATUS } from "@/lib/constants";
import { FOLLOW_UP_STATUS } from "@/lib/follow-up";
import { SURGERY_STATUS } from "@/lib/surgery";
import { DELIVERY_STATUS_LABEL, STATUS_LABEL as CONSENT_STATUS_LABEL, VALUABLES_STATUS_LABEL } from "@/lib/consents";
import { ALLERGY_STATUS_LABEL } from "@/lib/allergy-list";
import { MEDICATION_STATUS_LABEL } from "@/lib/medication-history";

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
  created: "info",
  accepted: "done",
  declined: "warn",
  revoked: "warn",
  reconsented: "info",
  signed: "done",
  verified: "done",
  refuted: "warn",
  handed_over: "info",
  returned: "info",
  discontinued: "warn",
  entered_in_error: "critical",
  allergy_override: "critical",
  printed: "neutral",
  confirmed: "done",
  cancelled: "warn",
  // Assets (0026).
  condition_changed: "info",
  disposed: "warn",
  approved: "done",
  rejected: "warn",
  received: "done",
  // Leave management (0027).
  applied: "info",
  adjusted: "info",
  // Approval requests (0028).
  raised: "info",
  resubmitted: "info",
  withdrawn: "neutral",
  limit_changed: "info",
  // Payroll (0029).
  generated: "info",
  regenerated: "info",
  finalised: "done",
  exported: "neutral",
  adjustment_added: "info",
};

/**
 * The words each record's status is shown in elsewhere in the app, by the
 * audit entry's entity (a bill's status is its visit's). Display only: an
 * entry stored with a raw status ("billed") reads as the app's label
 * ("Billed"); a value with no label, or one already written in words, is
 * shown as stored.
 */
const STATUS_WORDS: Record<string, Record<string, string>> = {
  appointment: APPOINTMENT_STATUS,
  bill: ENCOUNTER_STATUS,
  encounter: ENCOUNTER_STATUS,
  admission: ENCOUNTER_STATUS,
  follow_up: FOLLOW_UP_STATUS,
  surgery: SURGERY_STATUS,
  lab_order: LAB_ORDER_STATUS,
  radiology_order: RADIOLOGY_STATUS,
  // Consents and patient history (consents plan B4): "superseded", "entered_in_error" and the like in the app's words.
  general_consent: CONSENT_STATUS_LABEL,
  procedure_consent: CONSENT_STATUS_LABEL,
  valuables_declaration: VALUABLES_STATUS_LABEL,
  report_delivery_consent: DELIVERY_STATUS_LABEL,
  allergy: ALLERGY_STATUS_LABEL,
  medication_history: MEDICATION_STATUS_LABEL,
};

/**
 * One change as people read it: a raw `status` field and its values in the app's words. Shared with the Audit
 * Log's Record Corrections list (screen fixes), so a correction reads the same there as in the history panel.
 */
export function readableChange(entity: string, c: Change): Change {
  if (c.field !== "status") return c;
  const words = STATUS_WORDS[entity];
  const word = (v: string | null) => (v !== null && words && Object.hasOwn(words, v) ? words[v] : v);
  return { field: "Status", from: word(c.from), to: word(c.to) };
}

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
              {e.changes.map((raw) => readableChange(e.entity, raw)).map((c, i) => (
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
