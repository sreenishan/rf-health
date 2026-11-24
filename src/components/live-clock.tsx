"use client";

import * as React from "react";
import { clockDate, clockDayKey, clockTime } from "@/lib/clock";

/**
 * The dashboard banner's clock: hospital time (IST) and today's date.
 *
 * Hydration: the server passes the instant it rendered at (`initial`), and the
 * first client render prints that same instant with the same pure formatter
 * (@/lib/clock), so the markup matches; the clock starts ticking only after
 * mount. Under prefers-reduced-motion it drops the seconds and changes once a
 * minute instead of every second. Not a live region: a screen reader is not
 * told the time every second.
 */
export function LiveClock({ initial, className }: { initial: number; className?: string }) {
  const [now, setNow] = React.useState(initial);
  const [reduced, setReduced] = React.useState(false);

  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;
    const start = () => {
      window.clearTimeout(timer);
      const calm = mq.matches;
      setReduced(calm);
      const step = calm ? 60_000 : 1_000;
      const tick = () => {
        const t = Date.now();
        setNow(t);
        // On the boundary of the next second (or minute), so it never skips or stalls a step.
        timer = window.setTimeout(tick, step - (t % step) + 5);
      };
      tick();
    };
    start();
    mq.addEventListener("change", start);
    return () => {
      window.clearTimeout(timer);
      mq.removeEventListener("change", start);
    };
  }, []);

  const d = new Date(now);
  return (
    <div data-live-clock className={className}>
      <time dateTime={d.toISOString()} className="block whitespace-nowrap text-kpi-sm font-semibold text-rail-ink tnum sm:text-kpi">
        {clockTime(d, !reduced)}
      </time>
      <time dateTime={clockDayKey(d)} className="mt-[2px] block whitespace-nowrap text-label text-rail-ink-2">
        {clockDate(d)}
      </time>
    </div>
  );
}
