import { cn } from "@/lib/utils";

/**
 * Small, dependency-free SVG charts. They scale to their container's width
 * and inherit colour from `currentColor`, so a parent's text colour sets them.
 */

/** A trend line with a soft fill and a dot on the latest value. */
export function Sparkline({ values, label, className }: { values: number[]; label: string; className?: string }) {
  const w = 100;
  const h = 28;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => [i * step, h - 3 - (v / max) * (h - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const [lx, ly] = pts[pts.length - 1] ?? [w, h];
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`${label}: ${values.join(", ")}`}
      className={cn("h-[28px] w-full overflow-visible", className)}
    >
      <path d={`${line} L${w},${h} L0,${h} Z`} fill="currentColor" opacity={0.08} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth={1.75} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r={2.5} fill="currentColor" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Vertical bars for each hour in [from, to], with the current hour highlighted. */
export function HourBars({
  hours,
  from = 7,
  to = 21,
  currentHour,
}: {
  hours: number[];
  from?: number;
  to?: number;
  currentHour: number;
}) {
  const shown = hours.slice(from, to + 1);
  const max = Math.max(1, ...shown);
  const label = (h: number) => (h === 0 ? "12a" : h < 12 ? `${h}a` : h === 12 ? "12p" : `${h - 12}p`);
  return (
    <figure aria-label="OPD arrivals by hour today">
      <div className="flex h-[72px] items-end gap-[4px]">
        {shown.map((n, i) => {
          const h = from + i;
          return (
            <div key={h} className="group relative flex h-full flex-1 flex-col justify-end">
              <span
                className={cn(
                  "block rounded-t-[3px]",
                  h === currentHour ? "bg-accent" : n > 0 ? "bg-info/45" : "bg-surface-2"
                )}
                style={{ height: `${Math.max(n > 0 ? 8 : 4, (n / max) * 100)}%` }}
              />
              <span className="pointer-events-none absolute -top-[22px] left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded-[4px] bg-ink px-[5px] py-[1px] text-[11px] text-white group-hover:block">
                {n} at {label(h)}
              </span>
            </div>
          );
        })}
      </div>
      <figcaption className="mt-[6px] flex justify-between text-[11px] text-ink-3 tnum">
        <span>{label(from)}</span>
        <span>{label(Math.round((from + to) / 2))}</span>
        <span>{label(to)}</span>
      </figcaption>
    </figure>
  );
}
