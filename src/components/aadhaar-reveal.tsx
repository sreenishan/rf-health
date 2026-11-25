"use client";

import { useActionState } from "react";
import { Eye } from "lucide-react";
import { revealAadhaar, type AadhaarRevealState } from "@/app/actions/aadhaar";
import { SubmitButton } from "@/components/ui/submit-button";

/**
 * The administrator's "Show full Aadhaar" on the patient record (owner
 * decisions, 24 Nov 2026). A POST: the server decrypts the number, writes
 * "Aadhaar viewed" to the audit log and returns it in this response only.
 * It lives in this component's state, nowhere else: leaving or reloading the
 * page shows the masked number again, and a second look is a second audited
 * reveal. Rendered only for a role that may run revealAadhaar (canAct).
 */
export function AadhaarReveal({ patientId }: { patientId: number }) {
  const [state, action] = useActionState<AadhaarRevealState, FormData>(revealAadhaar, { kind: "idle" });
  const shown = state.kind === "shown" && state.patientId === patientId ? state.number : null;
  return (
    <div className="mt-[6px]">
      {shown ? (
        <p data-aadhaar-full className="font-mono text-label text-ink tnum">
          {shown}
          <span className="ml-[8px] font-sans text-caption text-ink-3">Shown once; this view is recorded.</span>
        </p>
      ) : (
        <form action={action}>
          <input type="hidden" name="patientId" value={patientId} />
          <SubmitButton variant="outline" size="sm" pendingText="Opening…">
            <Eye size={13} strokeWidth={2} aria-hidden />
            Show full Aadhaar
          </SubmitButton>
        </form>
      )}
      {state.kind === "error" && (
        <p role="alert" className="mt-[6px] text-caption text-critical">
          {state.message}
        </p>
      )}
    </div>
  );
}
