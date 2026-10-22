"use client";

import * as React from "react";
import { useLinkStatus } from "next/link";
import { Loader2 } from "lucide-react";

type Busy = { report: (key: string, pending: boolean) => void };

const BusyContext = React.createContext<Busy | null>(null);

/**
 * A <section> marked aria-busy while anything inside it is loading (a LinkPending link, or a control that calls
 * useBusyReport). Descendants fade with `group-aria-busy/<name>:` when the caller adds a named group.
 */
export function BusyRegion({
  className,
  children,
  ...rest
}: Omit<React.HTMLAttributes<HTMLElement>, "className" | "children"> & {
  className?: string;
  children: React.ReactNode;
}) {
  const [pending, setPending] = React.useState<Record<string, boolean>>({});
  const report = React.useCallback((key: string, on: boolean) => {
    setPending((p) => (Boolean(p[key]) === on ? p : { ...p, [key]: on }));
  }, []);
  const busy = Object.values(pending).some(Boolean);
  const value = React.useMemo(() => ({ report }), [report]);
  return (
    <BusyContext.Provider value={value}>
      <section {...rest} aria-busy={busy || undefined} className={className}>
        {children}
      </section>
    </BusyContext.Provider>
  );
}

/** Tells the enclosing BusyRegion (if any) that this control is, or is no longer, loading. */
export function useBusyReport(key: string, pending: boolean) {
  const report = React.useContext(BusyContext)?.report;
  React.useEffect(() => {
    if (!report) return;
    report(key, pending);
    return () => report(key, false);
  }, [report, key, pending]);
}

/**
 * Inside a <Link>: a small spinner while that link's page loads. Hidden from screen readers; the region's aria-busy
 * says it instead. Spacing comes from the link's gap.
 */
export function LinkPending({ id }: { id: string }) {
  const { pending } = useLinkStatus();
  useBusyReport(`link:${id}`, pending);
  return pending ? <Loader2 aria-hidden size={12} strokeWidth={2.25} className="shrink-0 motion-safe:animate-spin" /> : null;
}
