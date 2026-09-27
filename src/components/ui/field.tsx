import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Form controls: 36px tall, 8px radius, a clear border that turns accent-blue
 * with a soft ring on focus. Labels always sit above the control; placeholder
 * text is never the only label.
 */
const control =
  "w-full h-[36px] rounded-[8px] border border-line-2 bg-white px-[12px] text-[13.5px] text-ink shadow-[inset_0_1px_1px_rgb(15_29_43/0.03)] placeholder:text-ink-3/70 hover:border-[#b7c2cf] focus:border-accent focus:ring-[3px] focus:ring-accent/15 outline-none disabled:bg-surface-3 disabled:text-ink-3 aria-[invalid=true]:border-critical";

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
    className={cn(control, "h-auto min-h-[72px] py-[8px] leading-[20px]", className)}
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
      backgroundImage:
        "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%23637386' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
      backgroundPosition: "right 10px center",
    }}
    {...p}
  />
));
Select.displayName = "Select";

export function Label({
  children,
  required,
  className,
  ...p
}: React.LabelHTMLAttributes<HTMLLabelElement> & { required?: boolean }) {
  return (
    <label
      className={cn("mb-[6px] block text-[12.5px] font-medium leading-[16px] text-ink-2", className)}
      {...p}
    >
      {children}
      {required && (
        <span className="ml-0.5 text-critical" aria-hidden>
          *
        </span>
      )}
    </label>
  );
}

/**
 * Label + control pair. `span` sets how many of the 12 grid columns it takes on
 * desktop; below 768px every field takes the full row.
 */
export function Field({
  label,
  required,
  hint,
  span = 3,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  span?: number;
  children: React.ReactNode;
}) {
  return (
    <div
      className="col-span-12 md:[grid-column:var(--span)]"
      style={{ "--span": `span ${span} / span ${span}` } as React.CSSProperties}
    >
      <Label required={required}>{label}</Label>
      {children}
      {hint && <p className="mt-[6px] text-[12px] leading-[16px] text-ink-3">{hint}</p>}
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
  return (
    <div className={cn("grid grid-cols-12 gap-x-[20px] gap-y-[16px]", className)}>{children}</div>
  );
}

/** A titled group of fields, separated by a hairline rather than a card. */
export function FormSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-[28px] border-t border-line pt-[24px] first:mt-0 first:border-t-0 first:pt-0">
      <h3 className="mb-[16px] text-[14px] font-semibold tracking-[-0.01em] text-ink">{title}</h3>
      {children}
    </section>
  );
}
