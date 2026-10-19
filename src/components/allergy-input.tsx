"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Input } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { hasRecordedAllergy } from "@/lib/allergy";

/** What the fill button writes: one of the none-phrases @/lib/allergy reads as "no known allergy". */
export const NO_KNOWN_ALLERGIES = "No known allergies";

/**
 * The Known Allergies field on Register Patient and Edit Patient (UI-01): the
 * free-text input, plus a "No known allergies" button that writes that phrase
 * into it when the clerk asked and the patient has none. Nothing is filled
 * until the button is pressed; blank still means "not asked".
 *
 * The button never overwrites an allergy: it writes only into a blank field
 * or over a none-phrase, and is disabled while the field names an allergy
 * (read exactly as the banner reads it, by `hasRecordedAllergy`). On Edit
 * Patient a recorded "Penicillin" has to be cleared by hand first.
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
        className="align-middle sm:w-[calc(100%-192px)]"
      />
      <Button
        type="button"
        variant="secondary"
        disabled={names}
        title={names ? "Clear the field first" : undefined}
        // Disabled, it still takes the pointer so its title shows on hover.
        className="mt-[8px] w-full align-middle disabled:pointer-events-auto disabled:cursor-not-allowed sm:mt-0 sm:ml-[8px] sm:w-[184px]"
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
        No known allergies
      </Button>
    </>
  );
}
