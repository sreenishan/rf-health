import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * One button system for the whole product. Moderate radius, never a pill;
 * icon + label wherever the icon adds recognition.
 */
const button = cva(
  "inline-flex select-none items-center justify-center gap-2 rounded-[8px] font-medium whitespace-nowrap disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-accent text-white shadow-[0_1px_2px_rgb(15_29_43/0.12)] hover:bg-accent-hover",
        secondary:
          "border border-control-border bg-white text-ink shadow-[var(--shadow-card)] hover:border-control-border-hover hover:bg-surface-3",
        outline: "border border-accent-border bg-white text-accent hover:bg-accent-soft",
        ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink",
        danger:
          "bg-critical text-white shadow-[0_1px_2px_rgb(15_29_43/0.12)] hover:bg-critical-hover",
      },
      size: {
        // Explicit px: the root font is 13px, so rem-based h-8 would be 26px.
        // On touch screens (coarse pointer) sm and md grow to a 40px target;
        // mouse-driven desktop sizes are unchanged.
        sm: "h-[30px] px-[12px] text-[12.5px] pointer-coarse:h-[40px]",
        md: "h-[36px] px-[14px] text-[13px] pointer-coarse:h-[40px]",
        lg: "h-[40px] px-[16px] text-[13.5px]",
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
