/**
 * Shown while a route's server component resolves (and, in `next dev`, while
 * it compiles on first visit). Skeleton blocks in the shape of a standard page
 * (header, figures, table) rather than a spinner. The pulse runs only when the
 * user has not asked for reduced motion.
 */
function Bone({ className }: { className: string }) {
  return <div className={`rounded-[6px] bg-skeleton motion-safe:animate-pulse ${className}`} />;
}

export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading</span>
      <div className="mb-[24px] flex items-end justify-between gap-[16px]">
        <div className="space-y-[10px]">
          <Bone className="h-[30px] w-[240px]" />
          <Bone className="h-[14px] w-[320px] max-w-[70vw]" />
        </div>
        <Bone className="hidden h-[36px] w-[150px] sm:block" />
      </div>

      <div className="mb-[20px] grid grid-cols-2 gap-[12px] md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="rounded-[12px] border border-line bg-white p-[16px]">
            <Bone className="h-[11px] w-[90px]" />
            <Bone className="mt-[10px] h-[20px] w-[56px]" />
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-[12px] border border-line bg-white">
        <div className="flex items-center gap-[12px] border-b border-line px-[20px] py-[14px]">
          <Bone className="h-[36px] w-[280px] max-w-full" />
        </div>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex h-[48px] items-center gap-[24px] border-b border-line px-[20px] last:border-b-0">
            <Bone className="h-[13px] w-[180px]" />
            <Bone className="hidden h-[13px] w-[110px] sm:block" />
            <Bone className="hidden h-[13px] w-[70px] md:block" />
            <Bone className="hidden h-[13px] flex-1 lg:block" />
            <Bone className="h-[13px] w-[80px]" />
          </div>
        ))}
      </div>
    </div>
  );
}
