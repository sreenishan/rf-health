"use client";

import * as React from "react";
import { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Loading feedback for the Activity period. A new period is a change of
 * search params on the same page, so the route's loading screen never shows
 * while the server renders it; without this the control would sit still for
 * the seconds a slow network takes, and people click again.
 *
 * Presentation only: the same hrefs, the same GET form and field names. With
 * no script the links and the form work exactly as before.
 */

type Busy = { report: (key: string, pending: boolean) => void };

const BusyContext = React.createContext<Busy | null>(null);

/**
 * The Activity section itself, marked aria-busy while a new period loads.
 * Its figures fade a step (`group-aria-busy/activity:`) so the change is seen
 * as well as announced.
 */
export function ActivityRegion({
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
      <section {...rest} aria-busy={busy || undefined} className={cn("group/activity", className)}>
        {children}
      </section>
    </BusyContext.Provider>
  );
}

/** Tells the region this control is (or is no longer) loading a period. */
function useReport(key: string, pending: boolean) {
  const report = React.useContext(BusyContext)?.report;
  React.useEffect(() => {
    if (!report) return;
    report(key, pending);
    return () => report(key, false);
  }, [report, key, pending]);
}

/**
 * Inside a period link: a small spinner while that link's page loads. Hidden
 * from screen readers; the region's aria-busy says it instead.
 */
export function LinkPending({ id }: { id: string }) {
  const { pending } = useLinkStatus();
  useReport(`link:${id}`, pending);
  return pending ? (
    <Loader2 aria-hidden size={12} strokeWidth={2.25} className="ml-[6px] shrink-0 motion-safe:animate-spin" />
  ) : null;
}

/**
 * The custom From/To form. A plain GET form, so it still works without
 * script; with script it navigates in place like the preset links (so it
 * lands back on Activity, not the top of the page) and the button reads
 * "Applying" and is disabled until the new period has loaded.
 */
export function PeriodForm({
  action,
  className,
  children,
}: {
  action: string;
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  useReport("form", pending);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const [path, hash = ""] = action.split("#");
    const params = new URLSearchParams();
    new FormData(e.currentTarget).forEach((v, k) => {
      if (typeof v === "string") params.append(k, v);
    });
    const qs = params.toString();
    startTransition(() => {
      router.push(`${path}${qs ? `?${qs}` : ""}${hash ? `#${hash}` : ""}`);
    });
  }

  return (
    <form method="get" action={action} aria-label="Custom period" onSubmit={onSubmit} className={className}>
      {children}
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        disabled={pending}
        className="h-[32px] active:bg-surface-2 pointer-coarse:h-[40px]"
      >
        {pending && <Loader2 aria-hidden size={13} strokeWidth={2.25} className="motion-safe:animate-spin" />}
        {pending ? "Applying" : "Apply"}
      </Button>
    </form>
  );
}
