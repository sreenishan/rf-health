import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Shown while a route's server component resolves (and, in `next dev`, while
 * it compiles on first visit). Skeleton blocks in the shape of a standard page
 * on the shared set (the page header, a figure card, a table card) rather than
 * a spinner. The blocks are the shared Skeleton (decorative, aria-hidden),
 * which pulses only when the user has not asked for reduced motion. No h1:
 * pageShown (tests/support/ui.ts) waits for the page's own.
 */
export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading</span>

      {/* The page header: title, one line under it, an action on the right. */}
      <div className="mb-[24px] flex items-end justify-between gap-[16px]">
        <div className="min-w-0">
          <Skeleton className="h-[32px] w-[240px] max-w-[60vw]" />
          <Skeleton className="mt-[8px] h-[14px] w-[320px] max-w-[70vw]" />
        </div>
        <Skeleton className="hidden h-[36px] w-[150px] rounded-control sm:block" />
      </div>

      {/* A figure card: four cells on the card's hairline, as on the OPD Queue. */}
      <Card as="div" className="mb-[20px]">
        <div className="grid grid-cols-2 gap-px bg-line md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="bg-surface px-[16px] py-[14px] sm:px-[18px]">
              <Skeleton className="h-[11px] w-[90px] max-w-full" />
              <Skeleton className="mt-[10px] h-[28px] w-[56px]" />
              <Skeleton className="mt-[8px] h-[12px] w-[110px] max-w-full" />
            </div>
          ))}
        </div>
      </Card>

      {/* A table card: its toolbar, the column heads, then the rows. */}
      <Card as="div">
        <div className="flex items-center gap-[12px] border-b border-line px-gutter-sm py-[14px] sm:px-gutter">
          <Skeleton className="h-[36px] w-[280px] max-w-full rounded-control" />
          <Skeleton className="hidden h-[30px] w-[96px] rounded-full md:block" />
        </div>
        <div className="flex h-[40px] items-center gap-[24px] border-b border-line bg-surface-3 px-gutter-sm sm:px-gutter">
          <Skeleton pulse={false} className="h-[10px] w-[90px]" />
          <Skeleton pulse={false} className="hidden h-[10px] w-[70px] sm:block" />
          <Skeleton pulse={false} className="hidden h-[10px] w-[60px] md:block" />
          <Skeleton pulse={false} className="ml-auto h-[10px] w-[50px]" />
        </div>
        {Array.from({ length: 8 }, (_, i) => (
          <div
            key={i}
            className="flex h-[48px] items-center gap-[24px] border-b border-line px-gutter-sm last:border-b-0 sm:px-gutter"
          >
            <Skeleton className="h-[13px] w-[180px] max-w-[45%]" />
            <Skeleton className="hidden h-[13px] w-[110px] sm:block" />
            <Skeleton className="hidden h-[13px] w-[70px] md:block" />
            <Skeleton className="hidden h-[13px] flex-1 lg:block" />
            <Skeleton className="ml-auto h-[13px] w-[80px] lg:ml-0" />
          </div>
        ))}
      </Card>
    </div>
  );
}
