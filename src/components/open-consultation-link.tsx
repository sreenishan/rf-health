"use client";

import * as React from "react";
import Link from "next/link";
import { openConsultation } from "@/app/actions/clinical";
import { cn } from "@/lib/utils";

/**
 * A visit's consultation, by the patient's name (D-36, owner decision A; CD-2, D3-2: the doctor's half).
 *
 * With `marksInConsultation` (the doctor, on a visit not yet seen) a tap on the name does what the row's
 * Open Consultation button does: it posts `openConsultation`, which marks the visit In Consultation and
 * opens the consultation. So the board, the nurse's and the front desk's queues and the red-case alert stop
 * calling the patient waiting once the doctor has them, whichever of the two the doctor pressed. Without
 * it (the administrator reads the visit, D-09; a visit already seen) the name only opens the address.
 *
 * Always a link to /doctor/consult/<id> (the queue's test hooks: the name is the row's first link, with
 * that address). A click that opens a new tab or window (Ctrl, Cmd, Shift, Alt, the middle button) and a
 * page without JavaScript open the address only, as before. The server stays the authority:
 * openConsultation authorizes the doctor and only ever moves a status forward (setStatus).
 */
export function OpenConsultationLink({
  encounterId,
  marksInConsultation,
  className,
  children,
}: {
  encounterId: number;
  /** The name posts openConsultation (the doctor, on a visit before Consulted). */
  marksInConsultation: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const [pending, start] = React.useTransition();
  return (
    <Link
      href={`/doctor/consult/${encounterId}`}
      aria-busy={pending || undefined}
      className={cn(className, pending && "cursor-progress opacity-70")}
      onClick={
        marksInConsultation
          ? (e) => {
              if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              if (pending) return;
              const fd = new FormData();
              fd.set("encounterId", String(encounterId));
              start(async () => {
                // Redirects to the consultation once the visit is marked.
                await openConsultation(fd);
              });
            }
          : undefined
      }
    >
      {children}
    </Link>
  );
}
