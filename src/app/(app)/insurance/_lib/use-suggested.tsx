"use client";

import { inr } from "@/lib/money";

/**
 * A suggested figure beside an amount that starts empty (GAP-071, owner
 * decision D-17 A): the hint shows it, and "Use" copies it into the field,
 * where it can still be changed. Nothing is filled until "Use" is pressed.
 *
 * The field is found by its id (the one its caption names). The fields are
 * uncontrolled, so the copy raises an `input` event the way typing would.
 */
export function UseSuggested({ target, value, what }: { target: string; value: number; what: string }) {
  return (
    <>
      Suggested <span className="tnum font-medium text-ink-2">{inr(value)}</span>{" "}
      <button
        type="button"
        data-use-suggested={target}
        aria-label={`Use the suggested ${what} of ${inr(value)}`}
        className="rounded-[3px] px-[2px] font-medium text-accent hover:underline"
        onClick={() => {
          const field = document.getElementById(target);
          if (!(field instanceof HTMLInputElement)) return;
          field.value = String(value);
          field.dispatchEvent(new Event("input", { bubbles: true }));
          field.focus();
        }}
      >
        Use
      </button>
    </>
  );
}
