"use client";

import { useState } from "react";
import { ClipboardCopy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FIELD_PREFIX } from "@/lib/templates/payload";

/**
 * "Copy Refraction to Note" (Specialty EMR Phase 3): fills the ophthalmology note's
 * visual acuity, refraction and pressure fields from the latest refraction,
 * only when the doctor clicks (owner decision: nothing clinical goes in a note
 * unless the clinician typed or chose it). A field that already holds a value
 * is left as it is; the line under the button says how many were filled and
 * kept. Each filled field raises an `input` event, so the note's draft keeper
 * saves it like typing would.
 */
export function CopyRefractionIntoNote({ values, formId }: { values: Record<string, string>; formId: string }) {
  const [said, setSaid] = useState<string | null>(null);
  const copy = () => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;
    let filled = 0;
    let kept = 0;
    for (const [key, value] of Object.entries(values)) {
      const el = form.elements.namedItem(`${FIELD_PREFIX}${key}`) as HTMLInputElement | HTMLSelectElement | null;
      if (!el || !("value" in el)) continue;
      if (el.value.trim() !== "" && el.value !== value) {
        kept++;
        continue;
      }
      if (el.value === value) continue;
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      filled++;
    }
    setSaid(
      filled === 0 && kept === 0
        ? "The note already holds this refraction."
        : `${filled} ${filled === 1 ? "field" : "fields"} filled from the refraction${kept ? `; ${kept} already written in the note ${kept === 1 ? "was" : "were"} kept` : ""}. Check them before signing.`
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-x-[10px] gap-y-[6px]">
      <Button type="button" variant="secondary" size="sm" onClick={copy}>
        <ClipboardCopy size={14} aria-hidden />
        Copy Refraction to Note
      </Button>
      <span role="status" className="text-caption text-ink-2">
        {said}
      </span>
    </div>
  );
}
