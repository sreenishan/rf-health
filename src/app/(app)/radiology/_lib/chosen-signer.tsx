"use client";

import * as React from "react";

/**
 * The radiologist chosen in the report form, by name, inside the Sign & Report
 * question (D-43): "Sign this report as Dr. A. Kumar, MD?". It reads the form
 * it sits in, the select named `field`, as the question opens, and follows a
 * change made while it is open, so the question always names the signer the
 * form will send. Renders only once the question is asked (in the browser),
 * never in the server HTML.
 */
export function ChosenSigner({ field, fallback }: { field: string; fallback: string }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [name, setName] = React.useState("");

  // Before paint, so the question never shows the fallback for a frame.
  React.useLayoutEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const read = () => setName(chosenOptionText(form, field));
    read();
    form.addEventListener("change", read);
    return () => form.removeEventListener("change", read);
  }, [field]);

  return (
    <span ref={ref} data-chosen-signer className="font-semibold">
      {name || fallback}
    </span>
  );
}

/** The visible text of the option chosen in the form's select `field`; "" when none is chosen. */
function chosenOptionText(form: HTMLFormElement, field: string): string {
  const el = form.elements.namedItem(field);
  if (!(el instanceof HTMLSelectElement) || !el.value) return "";
  return el.selectedOptions[0]?.textContent?.trim() ?? "";
}
