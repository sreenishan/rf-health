"use client";

import { useEffect, useRef } from "react";

/**
 * Enter never submits this form (owner decision, 20 Oct 2026).
 *
 * Pressing Enter in a field submits its form by pressing the form's default
 * button: its first submit button in tree order. On a form whose buttons
 * decide something (Approve in Full, Record Settlement, Confirm Admission,
 * Close Visit, Issue...) that turns a key pressed while typing an amount or a
 * note into the decision, often not even the one the user meant: Enter after
 * a partial amount approved the whole estimate.
 *
 * Two parts stop it:
 *
 * - This is that default button, disabled and out of sight. The browser does
 *   not submit a form implicitly from a text-type field (text, number, tel,
 *   email, search, url, password, or no type) when the default button is
 *   disabled. It works from the server HTML, before the page's script has
 *   loaded and without JavaScript.
 * - The browser passes over a disabled default button for the other fields:
 *   Enter in a date, time or datetime-local field, on a range slider, or on
 *   a focused radio button or checkbox, presses the first submit button that
 *   is NOT disabled (checked 20 Oct 2026 in the headless shell the tests use:
 *   Enter in Admitted On pressed Reserve Selected Bed). So once the page's
 *   script runs, a keydown handler on the form cancels Enter on any of its
 *   `<input>`s other than a button. Without JavaScript, only text-type fields
 *   are covered.
 *
 * A click on any real button submits exactly as before (validation,
 * `name`/`value`, `formAction` and `formNoValidate` included). Enter in a box
 * (a textarea) still starts a new line, Enter or Space on a focused button
 * still presses it, and Enter that ends an IME composition is left alone.
 *
 * Put it FIRST in the form, before any other submit button: only the first
 * submit button is the default one. tests/no-implicit-submit.spec.ts holds
 * every consequential form to that.
 */
export function NoImplicitSubmit() {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.isComposing && e.target instanceof HTMLInputElement && !PRESSED_BY_ENTER.has(e.target.type)) {
        e.preventDefault();
      }
    };
    form.addEventListener("keydown", onKeyDown);
    return () => form.removeEventListener("keydown", onKeyDown);
  }, []);
  return <button ref={ref} type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />;
}

/** `<input>` types that are buttons: Enter on one presses that button, as the user meant. */
const PRESSED_BY_ENTER = new Set(["submit", "button", "image", "reset"]);
