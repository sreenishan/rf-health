import * as React from "react";
import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Form controls: 36px tall, 8px radius, a clear border (3:1 on white, so the
 * field's edge is visible to low-vision users) that darkens a step under the
 * pointer. Labels always sit above the control; placeholder text is never the
 * only label, and stays upright in ink-3 (a prompt opts into italic with
 * PROMPT_PLACEHOLDER at its call site).
 *
 * Focus has one indicator, never two: a 2px teal edge (the border plus a 1px
 * inner ring) inside a soft 3px halo. `focus:outline-hidden` stops the global
 * focus ring from drawing a second one, while keeping a transparent outline
 * on focus that Windows forced-colours mode paints in the system colour (it
 * drops the box-shadows). Invalid (`aria-invalid="true"`): a critical edge at
 * rest and on focus. Disabled: a quiet grey box with a not-allowed cursor.
 */
const control =
  "w-full h-[36px] rounded-control border border-control-border bg-surface px-[12px] text-body text-ink shadow-field placeholder:text-ink-3 hover:border-control-border-hover focus:border-accent focus:inset-ring-1 focus:inset-ring-accent focus:ring-[3px] focus:ring-accent/20 focus:outline-hidden disabled:cursor-not-allowed disabled:border-line-2 disabled:bg-surface-3 disabled:text-ink-3 disabled:shadow-none aria-[invalid=true]:border-critical aria-[invalid=true]:focus:border-critical aria-[invalid=true]:focus:inset-ring-critical aria-[invalid=true]:focus:ring-critical/15";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...p }, ref) => <input ref={ref} className={cn(control, className)} {...p} />
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...p }, ref) => (
  <textarea
    ref={ref}
    className={cn(control, "h-auto min-h-[72px] resize-y py-[8px] leading-[20px]", className)}
    {...p}
  />
));
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...p }, ref) => (
  <select
    ref={ref}
    className={cn(control, "appearance-none bg-no-repeat pr-[32px]", className)}
    style={{
      // Chevron in ink-3 (#5a6a7d); a data URI cannot read the CSS variable.
      backgroundImage:
        "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%235a6a7d' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
      backgroundPosition: "right 10px center",
    }}
    {...p}
  />
));
Select.displayName = "Select";

export function Label({
  children,
  required,
  srRequired = false,
  className,
  ...p
}: React.LabelHTMLAttributes<HTMLLabelElement> & {
  required?: boolean;
  /**
   * Also say "required" to screen readers. Leave off when the control itself
   * carries `required` (it is announced from there); Field decides this.
   */
  srRequired?: boolean;
}) {
  return (
    <label
      className={cn("mb-[6px] block text-label leading-[16px] font-medium text-ink-2", className)}
      {...p}
    >
      {children}
      {required && (
        <span className="ml-0.5 text-critical" aria-hidden>
          *
        </span>
      )}
      {required && srRequired && <span className="sr-only"> (required)</span>}
    </label>
  );
}

/**
 * A field's error message, in words, under its control (and hint): critical
 * text with a decorative icon. Give it an id and point the control at it with
 * `aria-describedby`, and set the control's `aria-invalid="true"` for the
 * critical edge. Field renders none itself.
 */
export function FieldError({
  id,
  children,
  className,
}: {
  id: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <p id={id} className={cn("mt-[6px] flex items-start gap-[6px] text-caption font-medium text-critical", className)}>
      <AlertCircle size={14} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Host elements a <label for> can point at. */
const LABELABLE = new Set(["input", "select", "textarea", "button", "meter", "output", "progress"]);

type ControlProps = { id?: string; required?: boolean; "aria-describedby"?: string };

/**
 * Label + control pair. `span` sets how many of the 12 grid columns it takes on
 * desktop; below 768px every field takes the full row.
 *
 * With a single control as its child (Input, Select, Textarea), the label is
 * tied to it (`htmlFor` / `id`, generated unless the control already has one)
 * and the hint is linked through `aria-describedby`. Pass `htmlFor` to point
 * the label at a control rendered elsewhere.
 */
export function Field({
  label,
  required,
  hint,
  span = 3,
  htmlFor,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  span?: number;
  /** Overrides the id the label points at (the child is then left as is). */
  htmlFor?: string;
  children: React.ReactNode;
}) {
  const autoId = React.useId();
  const hintId = `${autoId}-hint`;

  let content = children;
  let labelFor = htmlFor;
  let controlRequired = false;
  if (
    React.isValidElement<ControlProps>(children) &&
    children.type !== React.Fragment &&
    !(typeof children.type === "string" && !LABELABLE.has(children.type))
  ) {
    const own = children.props;
    controlRequired = !!own.required;
    const describedBy = hint
      ? [own["aria-describedby"], hintId].filter(Boolean).join(" ")
      : own["aria-describedby"];
    if (htmlFor) {
      if (hint) content = React.cloneElement(children, { "aria-describedby": describedBy });
    } else {
      labelFor = own.id ?? autoId;
      content = React.cloneElement(children, { id: labelFor, "aria-describedby": describedBy });
    }
  }

  return (
    <div
      className="col-span-12 md:[grid-column:var(--span)]"
      style={{ "--span": `span ${span} / span ${span}` } as React.CSSProperties}
    >
      <Label required={required} srRequired={!controlRequired} htmlFor={labelFor}>
        {label}
      </Label>
      {content}
      {hint && (
        <p id={hintId} className="mt-[6px] text-caption text-ink-3">
          {hint}
        </p>
      )}
    </div>
  );
}

/** 12-column form grid. Group related fields; no card border per field. */
export function FieldGrid({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn("grid grid-cols-12 gap-x-gutter gap-y-stack", className)}>{children}</div>;
}

/** A titled group of fields, separated by a hairline rather than a card. */
export function FormSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-section border-t border-line pt-[24px] first:mt-0 first:border-t-0 first:pt-0">
      <h3 className="mb-stack text-card-title font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}
