"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronDown, LogOut } from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";

/**
 * D-43 (part, owner decision A): on the inpatient chart the discharge form sits behind "Start discharge", so a
 * ward round never works past its final button. Sign & Save Note and Save Round Note stay one click. Since
 * hospital feedback step 3 the summary is drafted and signed on its own page, and the form here (offered only
 * once it is signed) is the Complete Discharge button alone.
 *
 * A native `<details>` disclosure: closed on arrival, opened by its summary with or without script. Once the
 * page's script runs it opens itself when a discharge is already under way in this tab: a draft the draft
 * keeper has put back (after a refused discharge, or an order raised meanwhile), or any value already in the
 * form. Effects run children first, so the keeper inside has restored its fields by the time this one looks.
 *
 * Test hook: `details[data-start-discharge]`, its `summary` reads "Start discharge".
 */
export function StartDischarge({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || el.open) return;
    const fields = el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      'form [name^="f_"]'
    );
    if (Array.from(fields).some((f) => f.type !== "hidden" && f.value.trim() !== "")) el.open = true;
  }, []);

  return (
    <details ref={ref} data-start-discharge className="group">
      <summary
        className={cn(
          buttonVariants({ variant: "secondary", size: "md" }),
          "mx-gutter my-[14px] cursor-pointer list-none [&::-webkit-details-marker]:hidden"
        )}
      >
        <LogOut size={14} aria-hidden />
        Start discharge
        <ChevronDown
          size={14}
          aria-hidden
          className="transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="border-t border-line">{children}</div>
    </details>
  );
}
