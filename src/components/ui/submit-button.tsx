"use client";

import * as React from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The submit button for every form that posts to a server action.
 *
 * While the form's action is running (`useFormStatus().pending`), every
 * SubmitButton in that form is disabled, so a second click cannot send the
 * form again, and neither can Enter: the browser does not submit a form
 * implicitly when its default button is disabled. The button the work belongs
 * to also gets `aria-busy` and a spinner.
 *
 * Which button the work belongs to comes from the browser itself: each button
 * listens for its form's native `submit` event and reads `event.submitter`. It
 * is the clicked button; or, for a submission made without one of the special
 * buttons (Enter through a hidden default button, a `requestSubmit()`), every
 * button that sends the form as it stands, that is one with no `name` and no
 * `formAction` of its own. That covers name/value pairs and `formAction`
 * buttons alike, where `useFormStatus().data` cannot: React leaves the
 * submitter's name/value out of `data` when the submitter has a formAction.
 *
 * What it leaves alone:
 * - Validation. `required`, `min`, `max` and `pattern` run before the browser
 *   fires `submit`, and an `onSubmit` that calls `preventDefault()` (a
 *   confirm, a client-side check) stops React before the action starts. In
 *   both cases `pending` never turns true, so nothing is disabled. It never
 *   sets `formNoValidate`; one given by the caller is passed through.
 * - The form. No reset, no controlled inputs. When the action ends (it
 *   returns, redirects back with a refusal, or throws to the error boundary),
 *   `pending` falls back to false, or the screen remounts, and the button is
 *   enabled again with whatever the page puts back in the fields.
 * - The server HTML. Before hydration `pending` is false, so the button is a
 *   plain `<button type="submit">` and a form posted without JavaScript works
 *   as before.
 *
 * The spinner takes the place of a leading icon, so a button with one keeps its
 * exact width. A text-only button keeps its label and gains the spinner in
 * front (wider by the spinner and its gap). A button never shrinks while busy:
 * its width at the moment of the submit is held as a minimum, which also
 * covers a shorter `pendingText`. With `spinner={false}` the children stay as
 * they are (or become `pendingText`).
 *
 * Only for forms whose `action` is a server action (a function). A GET filter
 * form posts to a URL, has no pending state to show, and keeps a plain button.
 */
export interface SubmitButtonProps extends ButtonProps {
  /** Shown beside the spinner while this button's submission runs. Default: the button's own label. */
  pendingText?: React.ReactNode;
  /** False when the children already show their own progress; the button is still blocked and busy. */
  spinner?: boolean;
  /**
   * A bare `<button>` styled only by `className`, for submit buttons outside
   * the Button system (sign-in, the account menu, the visually hidden default
   * buttons that pin what Enter submits). `variant` and `size` are ignored.
   */
  unstyled?: boolean;
}

type Submission = {
  /** This button is the one the running submission belongs to. */
  mine: boolean;
  /** The button's width when the form was submitted, held while it is busy. */
  width: number;
};

/** A submit button that sends the form exactly as it stands: no name/value and no formAction of its own. */
function sendsFormAsIs(el: Element): boolean {
  return !el.getAttribute("name") && !el.hasAttribute("formaction");
}

/** The width and stroke of a leading icon, whether it arrives as a lucide element or as server-rendered `<svg>`. */
function iconMetrics(node: React.ReactNode): { size: number | string; strokeWidth: number | string } | null {
  if (!React.isValidElement(node)) return null;
  // An icon component (a lucide forwardRef object) or the `<svg>` it renders to
  // on the server; never another tag such as a `<span>`, nor a fragment.
  const t = node.type;
  if (t !== "svg" && typeof t !== "object" && typeof t !== "function") return null;
  const p = node.props as { size?: number | string; width?: number | string; strokeWidth?: number | string };
  return { size: p.size ?? p.width ?? 15, strokeWidth: p.strokeWidth ?? 2 };
}

export function SubmitButton({
  children,
  pendingText,
  spinner = true,
  unstyled = false,
  type = "submit",
  variant,
  size,
  className,
  style,
  disabled,
  "aria-busy": ariaBusy,
  "aria-disabled": ariaDisabled,
  ...props
}: SubmitButtonProps) {
  const { pending } = useFormStatus();
  const ref = React.useRef<HTMLButtonElement>(null);
  const [submission, setSubmission] = React.useState<Submission | null>(null);

  React.useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    // Runs on the form itself, before React's root listener starts the action.
    // A submit that something then cancels never turns `pending` on, so a
    // stale `mine` here is harmless: the next submit overwrites it.
    const onSubmit = (event: SubmitEvent) => {
      const el = ref.current;
      if (!el) return;
      const by = event.submitter;
      setSubmission({
        mine: by === el || (sendsFormAsIs(el) && (!by || sendsFormAsIs(by))),
        width: el.getBoundingClientRect().width,
      });
    };
    form.addEventListener("submit", onSubmit);
    return () => form.removeEventListener("submit", onSubmit);
  }, []);

  const busy = pending && submission?.mine === true;

  let content: React.ReactNode = children;
  if (busy && !spinner) {
    if (pendingText !== undefined) content = pendingText;
  } else if (busy) {
    const items = React.Children.toArray(children);
    const icon = iconMetrics(items[0]);
    const spin = (
      <Loader2
        key="submit-spinner"
        aria-hidden
        size={icon?.size ?? (size === "sm" ? 13 : 15)}
        strokeWidth={icon?.strokeWidth ?? 2}
        className="motion-safe:animate-spin"
      />
    );
    if (pendingText !== undefined) content = [spin, <React.Fragment key="submit-label">{pendingText}</React.Fragment>];
    else content = [spin, ...(icon ? items.slice(1) : items)];
  }

  const shared = {
    ...props,
    ref,
    type,
    disabled: disabled || pending,
    "aria-disabled": pending || ariaDisabled || undefined,
    "aria-busy": busy || ariaBusy || undefined,
    style: busy && submission ? { ...style, minWidth: submission.width } : style,
    children: content,
  };

  if (unstyled) return <button {...shared} className={className} />;
  return (
    <Button
      {...shared}
      variant={variant}
      size={size}
      // Every blocked button dims; the one doing the work stays at full strength.
      className={cn("disabled:aria-busy:opacity-100", className)}
    />
  );
}
