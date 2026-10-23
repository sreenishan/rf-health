"use client";

import * as React from "react";
import { inr } from "@/lib/money";
import { cn } from "@/lib/utils";
import { outstandingAfter } from "./outstanding";

/**
 * D-17: "Outstanding after this", live under the settlement's two amounts on
 * the claim screen. As the clerk types the settled and the disallowed amount,
 * it shows what the claim will still be owed once the settlement is recorded
 * (./outstanding.ts reads the fields as the server will). With both still
 * empty it reads the whole claim.
 *
 * An `<output>` naming the two fields it is worked out from: it is part of no
 * submission and carries no name. It listens for `input` and `reset` on its
 * own form (the fields are uncontrolled; a "Use" hint raises the same `input`
 * event), so nothing in the form changes. In the server HTML, and without
 * script, it reads the whole claim. Test hook: `data-outstanding-after`, its
 * figure in `data-outstanding-amount`.
 */
export function OutstandingAfter({
  claimed,
  settledField,
  disallowedField,
  className,
}: {
  /** The claimed amount, in whole rupees. */
  claimed: number;
  /** The ids of the two fields. */
  settledField: string;
  disallowedField: string;
  className?: string;
}) {
  const ref = React.useRef<HTMLOutputElement>(null);
  const [typed, setTyped] = React.useState<{ settled: string; disallowed: string }>({ settled: "", disallowed: "" });

  React.useEffect(() => {
    const form = ref.current?.closest("form");
    const value = (id: string) => {
      const el = document.getElementById(id);
      return el instanceof HTMLInputElement ? el.value : "";
    };
    const read = () => setTyped({ settled: value(settledField), disallowed: value(disallowedField) });
    // A form reset (React resets the form once its action has run, e.g. after a
    // refusal) fires before the fields empty: read them once it has happened.
    let pending: ReturnType<typeof setTimeout> | undefined;
    const afterReset = () => {
      clearTimeout(pending);
      pending = setTimeout(read, 0);
    };
    // Anything typed before the script ran counts too.
    read();
    form?.addEventListener("input", read);
    form?.addEventListener("reset", afterReset);
    return () => {
      clearTimeout(pending);
      form?.removeEventListener("input", read);
      form?.removeEventListener("reset", afterReset);
    };
  }, [settledField, disallowedField]);

  const { outstanding } = outstandingAfter(claimed, typed.settled, typed.disallowed);

  return (
    <output
      ref={ref}
      htmlFor={`${settledField} ${disallowedField}`}
      data-outstanding-after
      className={cn(
        "flex items-baseline justify-between gap-[12px] rounded-control border border-line bg-surface px-[12px] py-[8px] text-label",
        className
      )}
    >
      <span className="text-ink-2">Outstanding after this</span>
      <span
        data-outstanding-amount
        className={cn("text-card-title font-semibold tnum", outstanding > 0 ? "text-warn" : "text-ink")}
      >
        {inr(outstanding)}
      </span>
    </output>
  );
}
