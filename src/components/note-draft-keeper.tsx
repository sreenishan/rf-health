"use client";

import { useEffect, useRef } from "react";

/**
 * Keeps an unsigned clinical note alive across the navigations that raising an
 * order causes, and across a signature the server refuses.
 *
 * The consultation screen deliberately uses three sibling forms (§5.5: fill the
 * note, raise two lab orders and a prescription, then sign). Adding an order is
 * a server action that ends in `redirect` back to the same screen, and
 * `<TemplateForm>` is uncontrolled — so without this, a consultant who types the
 * note first and then raises a lab order watches the note vanish. That is the
 * exact order the demo walkthrough follows, so it would fail live on stage. The
 * same happens when signing is refused (a required specialty field left
 * empty): the screen comes back with the message and the note as typed.
 *
 * Render it inside the note's `<form>`: it keeps that form's `f_*` fields only,
 * so a second note form on the same screen (the discharge summary beside a
 * round note) is never mixed in. Values are mirrored into sessionStorage on
 * every keystroke and restored on mount. Give `draftKey` something that
 * changes once the note is saved (the screen's note count, say) so a saved
 * note never comes back as the next draft.
 */
export function NoteDraftKeeper({ draftKey }: { draftKey: string }) {
  const anchor = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    type Ctl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    const fields = () => Array.from(form.querySelectorAll<Ctl>('[name^="f_"]'));

    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey) ?? "{}") as Record<string, string>;
      for (const el of fields()) {
        const v = saved[el.name];
        // Only restore a real answer, so a blank draft cannot wipe a value the
        // screen carried over from the chart (the discharge summary's).
        if (typeof v === "string" && v !== "") el.value = v;
      }
    } catch {
      try {
        sessionStorage.removeItem(draftKey);
      } catch {
        /* storage disabled */
      }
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

    form.addEventListener("input", save);
    form.addEventListener("change", save);
    return () => {
      form.removeEventListener("input", save);
      form.removeEventListener("change", save);
    };
  }, [draftKey]);

  return <span ref={anchor} hidden />;
}
