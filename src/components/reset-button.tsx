"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { resetDemo } from "@/app/actions/reset";

/**
 * §6: the presenter runs this walkthrough four times in one afternoon. One
 * click wipes and re-seeds. Admin login only.
 */
export function ResetButton() {
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();

  if (!confirming) {
    return (
      <Button
        variant="secondary"
        size="sm"
        onClick={() => setConfirming(true)}
        aria-label="Reset Demo"
        className="no-print max-sm:w-[36px] max-sm:px-0 lg:max-xl:w-[36px] lg:max-xl:px-0"
      >
        <RotateCcw size={14} strokeWidth={2} />
        {/* Icon only on phones, and beside the full sidebar on small laptops. */}
        <span className="max-sm:sr-only lg:max-xl:sr-only">Reset Demo</span>
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-1.5 no-print">
      <span className="hidden text-[12px] text-ink-3 sm:inline">Wipe &amp; re-seed?</span>
      <Button
        variant="danger"
        size="sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await resetDemo();
            setConfirming(false);
            router.refresh();
          })
        }
      >
        {pending ? "Resetting…" : "Yes, reset"}
      </Button>
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </div>
  );
}
