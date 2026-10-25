"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { SubmitButton } from "@/components/ui/submit-button";

/** The question the confirm step asks before demo mode is switched on. */
const DEMO_MODE_ON_PROMPT =
  "Switch demo mode on? Anyone who opens the login page can then sign in with one click as any active login, the administrator included.";

/**
 * The Sign-in Mode form's button (Masters > Security).
 *
 * Owner decision D-43 A (UI-23 in the UI review): switching demo mode ON asks once, inline, before it is
 * saved. Demo mode opens one-click sign-in as any active login, the administrator's included (P0-3), so the
 * first press turns the button into the shared confirm row (src/components/confirm-submit.tsx): the question,
 * then Confirm and Back. Confirm sends the form; Back, or Escape, puts the button back and sends nothing.
 *
 * Only that switch asks. Saving the mode already in force, or switching demo mode off ("Passwords required",
 * which already says it signs one-click sessions out), sends on the first press as before. Which case applies
 * is read from the form's own demoMode radios as they change.
 *
 * Behaviour it leaves alone: the form, its radios, its action and the server's checks are the page's; this
 * renders buttons only. Before the page's script runs (and without JavaScript) the button is the plain submit
 * button it always was: the confirm is a convenience, not a guard (D-43).
 *
 * Test hook: the confirm step's own `data-confirm-submit` ("ready", "confirming") is there only while the
 * form would switch demo mode on.
 */
export function SignInModeSubmit({ demoMode }: { demoMode: boolean }) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [choice, setChoice] = React.useState<"on" | "off">(demoMode ? "on" : "off");

  React.useEffect(() => {
    const form = rootRef.current?.closest("form");
    if (!form) return;
    const read = () => setChoice(new FormData(form).get("demoMode") === "on" ? "on" : "off");
    // The radio the browser restored (Back, a reload) counts as much as one clicked.
    read();
    form.addEventListener("change", read);
    return () => form.removeEventListener("change", read);
  }, []);

  // `contents`: the wrapper takes no box, so the button sits in the form's footer row as before.
  return (
    <div ref={rootRef} className="contents">
      {!demoMode && choice === "on" ? (
        <ConfirmSubmit
          prompt={DEMO_MODE_ON_PROMPT}
          className="sm:ml-auto data-[confirm-submit=confirming]:w-full sm:data-[confirm-submit=confirming]:max-w-[520px]"
        >
          <ShieldCheck size={15} strokeWidth={2} aria-hidden />
          Save Sign-in Mode
        </ConfirmSubmit>
      ) : (
        <SubmitButton>
          <ShieldCheck size={15} strokeWidth={2} aria-hidden />
          Save Sign-in Mode
        </SubmitButton>
      )}
    </div>
  );
}
