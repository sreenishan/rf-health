"use client";

import * as React from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { cn } from "@/lib/utils";

/**
 * An inline "Confirm · Back" second step on a final, one-way commit (owner decision D-43 A; UI-23 in the UI
 * review). No modal. The decision names Release Report (lab result screen), Sign & Report, Generate Final
 * Bill, Submit Claim, Void Bill and switching demo mode on; this is the one control for all of them.
 *
 * The first press of the button does not send the form. It turns the button into one inline row: the question
 * (`prompt`: what will happen, in words, with the figures that matter) above Confirm and Back. Confirm is the
 * form's real submit button (a SubmitButton, so the pending state, the spinner and the blocked second press are
 * the usual ones); Back, or Escape inside the row, puts the button back and focus on it. When the row opens,
 * focus goes to Back, the safe choice (as on Reset Demo). Once a submission ends without leaving the page (a
 * refusal sent back with its message), the row closes again, so a fresh look comes before a fresh press.
 *
 * Behaviour it leaves alone:
 * - The browser's own checks. A press on a form whose fields are not yet valid (`required` and the like) is
 *   not intercepted: the browser shows its message and sends nothing, exactly as without this step.
 * - The form. Its action, fields, hidden values and any one-time token are the caller's; this renders buttons
 *   only, inside the caller's `<form>`, and no field.
 * - Without JavaScript. Before the page's script runs, the button is a plain submit button and sends the form
 *   at once: the confirm is a convenience, not a guard (D-43). The server's own checks stand either way.
 *
 * Test hook: the wrapper's `data-confirm-submit` is "idle" in the server HTML, "ready" once the script has
 * taken the button over, and "confirming" while the row is open. The row is a `group` named by the question.
 */
export function ConfirmSubmit({
  children,
  prompt,
  confirmLabel = "Confirm",
  backLabel = "Back",
  variant,
  size,
  buttonClassName,
  className,
}: {
  /** The button as it first reads ("Release Report"), with a leading icon if it has one. */
  children: React.ReactNode;
  /** The question the row asks: what pressing Confirm will do. */
  prompt: React.ReactNode;
  confirmLabel?: string;
  backLabel?: string;
  /** The button's and Confirm's variant and size (Back is always secondary). */
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  /** On the button and on Confirm, e.g. "w-full" in a rail. */
  buttonClassName?: string;
  /** On the wrapper. */
  className?: string;
}) {
  const [confirming, setConfirming] = React.useState(false);
  const ready = useHydrated();
  const { pending } = useFormStatus();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const backRef = React.useRef<HTMLButtonElement>(null);
  const wasConfirming = React.useRef(false);
  const wasPending = React.useRef(false);
  const promptId = React.useId();

  // Focus follows the step: Back when the row opens, the button when it closes.
  React.useEffect(() => {
    if (confirming) backRef.current?.focus();
    else if (wasConfirming.current) rootRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  // A submission that ended with the page still here (a refusal and its message): back to the button.
  React.useEffect(() => {
    if (wasPending.current && !pending) setConfirming(false);
    wasPending.current = pending;
  }, [pending]);

  const ask = (e: React.MouseEvent<HTMLButtonElement>) => {
    const form = e.currentTarget.form;
    // Fields not yet valid: let this press go on, so the browser says what is missing and sends nothing.
    if (form && !form.checkValidity()) return;
    e.preventDefault();
    setConfirming(true);
  };

  const back = () => {
    if (!pending) setConfirming(false);
  };

  return (
    <div
      ref={rootRef}
      data-confirm-submit={confirming ? "confirming" : ready ? "ready" : "idle"}
      className={className}
    >
      {confirming ? (
        <div
          role="group"
          aria-labelledby={promptId}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              back();
            }
          }}
          className="rounded-control border border-line bg-surface-3 p-[12px]"
        >
          <p id={promptId} className="text-label font-medium text-ink">
            {prompt}
          </p>
          <div className="mt-[10px] flex flex-wrap items-center gap-[8px]">
            <SubmitButton
              variant={variant}
              size={size}
              aria-describedby={promptId}
              className={cn("min-w-0 flex-1", buttonClassName)}
            >
              {confirmLabel}
            </SubmitButton>
            <Button ref={backRef} type="button" variant="secondary" size={size} disabled={pending} onClick={back}>
              {backLabel}
            </Button>
          </div>
        </div>
      ) : (
        <SubmitButton variant={variant} size={size} className={buttonClassName} onClick={ask}>
          {children}
        </SubmitButton>
      )}
    </div>
  );
}

const subscribeNever = () => () => {};

/** False in the server HTML and while hydrating, true once the page's script runs this component. */
function useHydrated(): boolean {
  return React.useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false
  );
}
