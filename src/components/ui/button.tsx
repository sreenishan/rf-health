import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * One button system for the whole product. Moderate radius (the control
 * radius, 8px), never a pill; icon + label wherever the icon adds recognition.
 *
 * Filled buttons (primary, danger) carry `shadow-control`, white ones
 * (secondary, outline in danger red) `shadow-card`. Hover steps the ground or
 * edge one shade darker and pressing holds it; nothing moves. Focus is the
 * global ring, which follows the 8px corners. No default `type`: a Button with
 * no type inside a form submits, as a native button does.
 */
const button = cva(
  "inline-flex select-none items-center justify-center gap-2 rounded-control font-medium whitespace-nowrap disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-accent text-white shadow-control hover:bg-accent-hover active:bg-accent-hover",
        secondary:
          "border border-control-border bg-surface text-ink shadow-card hover:border-control-border-hover hover:bg-surface-3 active:bg-surface-2",
        outline:
          "border border-accent-border bg-surface text-accent hover:border-accent hover:bg-accent-soft active:bg-accent-soft",
        ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink active:bg-line",
        danger: "bg-critical text-white shadow-control hover:bg-critical-hover active:bg-critical-hover",
        // Additive: the outline danger look four call sites build by hand today (DANGER_OUTLINE and similar).
        "danger-outline":
          "border border-critical-border bg-surface text-critical shadow-card hover:border-critical hover:bg-critical-soft active:bg-critical-soft",
      },
      size: {
        // Explicit px: the root font is 13px, so rem-based h-8 would be 26px.
        // On touch screens (coarse pointer) sm and md grow to a 40px target;
        // mouse-driven desktop sizes are unchanged.
        sm: "h-[30px] px-[12px] text-label pointer-coarse:h-[40px]",
        md: "h-[36px] px-[14px] text-body-sm pointer-coarse:h-[40px]",
        lg: "h-[40px] px-[16px] text-body",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof button> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={cn(button({ variant, size }), className)} {...props} />
  )
);
Button.displayName = "Button";

export { button as buttonVariants };
