"use client";

import { useEffect } from "react";

/**
 * Keeps an unsigned clinical note alive across the navigations that raising an
 * order causes.
 *
 * The consultation screen deliberately uses three sibling forms (§5.5: fill the
 * note, raise two lab orders and a prescription, then sign). Adding an order is
 * a server action that ends in `redirect` back to the same screen, and
 * `<TemplateForm>` is uncontrolled — so without this, a consultant who types the
 * note first and then raises a lab order watches the note vanish. That is the
 * exact order the demo walkthrough follows, so it would fail live on stage.
 *
 * Values are mirrored into sessionStorage on every keystroke and restored on
 * mount. Once the note is signed the form is no longer rendered, and the absence
 * of any `f_*` field is what clears the draft.
 */
export function NoteDraftKeeper({ draftKey }: { draftKey: string }) {
  useEffect(() => {
    type Ctl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    const fields = () => Array.from(document.querySelectorAll<Ctl>('[name^="f_"]'));

    const els = fields();
    if (els.length === 0) {
      // Note has been signed and is now read-only — the draft is spent.
      sessionStorage.removeItem(draftKey);
      return;
    }

    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey) ?? "{}") as Record<string, string>;
      for (const el of els) {
        const v = saved[el.name];
        // Only restore a real answer, so a blank draft cannot wipe a template
        // default the renderer just supplied.
        if (typeof v === "string" && v !== "") el.value = v;
      }
    } catch {
      sessionStorage.removeItem(draftKey);
    }

    const save = () => {
      const out: Record<string, string> = {};
      for (const el of fields()) out[el.name] = el.value;
      try {
        sessionStorage.setItem(draftKey, JSON.stringify(out));
      } catch {
        /* storage full or disabled — the note simply falls back to old behaviour */
      }
    };

    document.addEventListener("input", save);
    document.addEventListener("change", save);
    return () => {
      document.removeEventListener("input", save);
      document.removeEventListener("change", save);
    };
  }, [draftKey]);

  return null;
}
