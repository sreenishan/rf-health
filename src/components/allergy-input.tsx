"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Input } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { hasRecordedAllergy } from "@/lib/allergy";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { cn } from "@/lib/utils";

/** What the fill button writes: one of the none-phrases @/lib/allergy reads as "no known allergy". */
export const NO_KNOWN_ALLERGIES = "No known allergies";

/** Why the fill button is unavailable while the field names an allergy. */
const CLEAR_FIRST = "Clear the field first";

/**
 * The Known Allergies field on Register Patient and Edit Patient (UI-01): the
 * free-text input, plus a "No Known Allergies" button (Title Case like every
 * button, D-50) that writes the phrase "No known allergies" into it when the
 * clerk asked and the patient has none. Nothing is filled until the button is
 * pressed; blank still means "not asked".
 *
 * The button never overwrites an allergy: it writes only into a blank field
 * or over a none-phrase, and is unavailable (aria-disabled, with the reason
 * "Clear the field first") while the field names an allergy (read exactly as
 * the banner reads it, by `hasRecordedAllergy`). On Edit Patient a recorded
 * "Penicillin" has to be cleared by hand first. The empty field's placeholder
 * is a prompt set in italics (PROMPT_PLACEHOLDER, UI-03), never an example
 * that could read as recorded text (UI-B2-PREFILL).
 *
 * `id` and `aria-describedby` come from the surrounding <Field>, which ties
 * its label and hint to the input.
 */
export function AllergyInput({
  defaultValue,
  placeholder,
  id,
  "aria-describedby": describedBy,
}: {
  defaultValue?: string;
  placeholder?: string;
  id?: string;
  "aria-describedby"?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const reasonId = useId();
  const [value, setValue] = useState(defaultValue ?? "");
  // Text typed before the page hydrated is in the input, not in the state.
  useEffect(() => {
    if (ref.current) setValue(ref.current.value);
  }, []);
  const names = hasRecordedAllergy(value);

  // Siblings, not wrapped: the input stays the control right after the
  // field's label. On one line from sm, the button below it on a phone.
  return (
    <>
      <Input
        ref={ref}
        id={id}
        aria-describedby={describedBy}
        name="allergies"
        autoComplete="off"
        defaultValue={defaultValue}
        placeholder={placeholder}
        onChange={(e) => setValue(e.currentTarget.value)}
        className={cn("align-middle sm:w-[calc(100%-192px)]", PROMPT_PLACEHOLDER)}
      />
      {/* Unavailable while the field names an allergy, but aria-disabled
          rather than disabled: it stays in the Tab order, and keyboard and
          screen-reader users are told why (the description below); the mouse
          gets the same reason as a tooltip. The click handler refuses. */}
      <Button
        type="button"
        variant="secondary"
        aria-disabled={names || undefined}
        aria-describedby={names ? reasonId : undefined}
        title={names ? CLEAR_FIRST : undefined}
        className="mt-[8px] w-full align-middle aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:border-control-border aria-disabled:hover:bg-surface aria-disabled:active:bg-surface sm:mt-0 sm:ml-[8px] sm:w-[184px]"
        onClick={() => {
          const el = ref.current;
          if (!el || hasRecordedAllergy(el.value)) return;
          el.value = NO_KNOWN_ALLERGIES;
          setValue(NO_KNOWN_ALLERGIES);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.focus();
        }}
      >
        <Check size={14} strokeWidth={2} aria-hidden />
        No Known Allergies
      </Button>
      {names && (
        <span id={reasonId} className="sr-only">
          {CLEAR_FIRST}
        </span>
      )}
    </>
  );
}
