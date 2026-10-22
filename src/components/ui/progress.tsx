import { cn } from "@/lib/utils";
import { TONE_FILL, type StatusTone } from "./tone";

export type ProgressSegment = { value: number; tone: StatusTone; label: string };

/**
 * A proportion as a thin rounded bar on a neutral track, one or more segments. An empty total draws an honest empty
 * track. Announced as one image with its words ("occupied 24, discharge pending 2 of 42"), so the colours never have
 * to speak for themselves. A square or sized meter is the same bar with a className (e.g. "h-1.5 w-24 rounded-[1px]").
 */
export function Progress({
  segments,
  total,
  label,
  size = "md",
  className,
}: {
  segments: ProgressSegment[];
  total: number;
  /** Overrides the generated description. */
  label?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const pct = (n: number) => (total <= 0 ? 0 : Math.min(100, Math.max(0, (n / total) * 100)));
  const described =
    label ??
    (total > 0
      ? `${segments.filter((s) => s.value > 0).map((s) => `${s.label} ${s.value}`).join(", ") || "none"} of ${total}`
      : "nothing to show");
  return (
    <span
      role="img"
      aria-label={described}
      className={cn("flex w-full overflow-hidden rounded-full bg-line", size === "sm" ? "h-[4px]" : "h-[6px]", className)}
    >
      {segments.map((s, i) =>
        s.value > 0 ? (
          <span key={i} className={cn("block h-full", TONE_FILL[s.tone])} style={{ width: `${pct(s.value)}%` }} />
        ) : null
      )}
    </span>
  );
}
