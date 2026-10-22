import { cn } from "@/lib/utils";

/** A grey block standing in for content that is still loading. Decorative; pulses only without reduced motion. */
export function Skeleton({ className, pulse = true }: { className?: string; pulse?: boolean }) {
  return (
    <span aria-hidden className={cn("block rounded-chip bg-skeleton", pulse && "motion-safe:animate-pulse", className)} />
  );
}
