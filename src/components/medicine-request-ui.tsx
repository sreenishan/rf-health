import * as React from "react";
import { StatusPill } from "@/components/ui/badge";
import {
  REQUEST_STATUS_LABEL,
  REQUEST_STATUS_TONE,
  URGENCY_LABEL,
  URGENCY_TONE,
  type RequestStatus,
  type Urgency,
} from "@/lib/medicine-request";

/**
 * The two pills the medicine request screens share (hospital feedback step
 * 4): the urgency (STAT in the critical tone, Urgent in amber, Routine
 * neutral) and the status (Requested, Ready, Issued, Not available). Each
 * says its state in words; the tone only repeats it.
 */
export function UrgencyPill({ urgency, className }: { urgency: string; className?: string }) {
  const u = urgency as Urgency;
  return (
    <StatusPill tone={URGENCY_TONE[u] ?? "neutral"} className={className}>
      {URGENCY_LABEL[u] ?? urgency}
    </StatusPill>
  );
}

export function RequestStatusPill({ status, className }: { status: string; className?: string }) {
  const s = status as RequestStatus;
  return (
    <StatusPill tone={REQUEST_STATUS_TONE[s] ?? "neutral"} className={className}>
      {REQUEST_STATUS_LABEL[s] ?? status}
    </StatusPill>
  );
}
