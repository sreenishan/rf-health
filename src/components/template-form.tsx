"use client";

import { useEffect, useId, useRef, useState } from "react";
import { templateSections, type ClinicalTemplate, type TemplateField } from "@/lib/templates/types";
import { FIELD_PREFIX } from "@/lib/templates/payload";
import { fieldFormLabel, type SpecialtyField, type SpecialtySection } from "@/lib/templates/specialty-fields";
import { Button } from "@/components/ui/button";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";

/**
 * The one generic renderer that reads a template's sections and fields (§3).
 * Every specialty renders through this — there is no per-specialty form
 * component anywhere in the app.
 *
 * Fields post as plain form inputs named `f_<key>`; the server action collects
 * them back into `clinical_note.payload`.
 *
 * A new note starts empty (owner decision): nothing clinical is in it unless
 * the clinician types it or chooses it. A field with normal findings offers a
 * "Normal" button that puts them in on a click, and asks first before replacing
 * text already there. `initial` is only for values the caller carries over
 * from the chart (the discharge summary).
 *
 * `specialty` adds the specialty's own fields (Masters, Specialties) as a last
 * section titled with its name. They post as `f_sf_<slug>`, like any field.
 */
export function TemplateForm({
  template,
  mode = "consult",
  initial,
  specialty,
}: {
  template: ClinicalTemplate;
  mode?: "consult" | "round";
  initial?: Record<string, string>;
  specialty?: SpecialtySection | null;
}) {
  const sections = templateSections(template, mode);

  return (
    <div className="space-y-4">
      {sections.map((section) => (
        <section
          key={section.title}
          className="border-t border-line pt-3 first:border-t-0 first:pt-0"
        >
          <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
            {section.title}
          </h3>
          <FieldGrid>
            {section.fields.map((f) => (
              <TemplateControl key={f.key} field={f} value={initial?.[f.key] ?? ""} />
            ))}
          </FieldGrid>
        </section>
      ))}
      {specialty && specialty.fields.length > 0 && (
        <section
          // A specialty may share its name with a template section; keep the keys apart.
          key="specialty-fields"
          className="border-t border-line pt-3 first:border-t-0 first:pt-0"
        >
          <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
            {specialty.title}
          </h3>
          <FieldGrid>
            {specialty.fields.map((f) => (
              <TemplateControl key={f.key} field={asTemplateField(f)} value={initial?.[f.key] ?? ""} />
            ))}
          </FieldGrid>
        </section>
      )}
    </div>
  );
}

/** A specialty field drawn like a template field: the label names a number's unit. */
function asTemplateField(f: SpecialtyField): TemplateField {
  return {
    key: f.key,
    label: fieldFormLabel(f),
    type: f.type,
    span: f.type === "textarea" ? 12 : f.type === "text" ? 6 : 4,
    options: f.options,
    required: f.required,
  };
}

/** One labelled control, with the "Normal" button when the field offers normal findings. */
function TemplateControl({ field: f, value }: { field: TemplateField; value: string }) {
  const id = useId();
  const name = `${FIELD_PREFIX}${f.key}`;
  const normal = f.normalText && (f.type === "text" || f.type === "textarea") ? f.normalText : undefined;

  const control =
    f.type === "textarea" ? (
      <Textarea
        id={id}
        name={name}
        defaultValue={value}
        required={f.required}
        placeholder={f.placeholder}
        rows={3}
      />
    ) : f.type === "select" ? (
      <Select id={id} name={name} defaultValue={value} required={f.required}>
        <option value="">Select…</option>
        {(f.options ?? []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
    ) : (
      <Input
        id={id}
        name={name}
        type={f.type === "number" ? "number" : "text"}
        // Any decimal: an ejection fraction or a weight is rarely a whole number.
        step={f.type === "number" ? "any" : undefined}
        inputMode={f.type === "number" ? "decimal" : undefined}
        defaultValue={value}
        required={f.required}
        placeholder={f.placeholder}
      />
    );

  return (
    <Field label={f.label} required={f.required} span={f.span ?? 6} htmlFor={id}>
      {normal ? (
        <>
          {control}
          <NormalFindings controlId={id} label={f.label} text={normal} />
        </>
      ) : (
        control
      )}
    </Field>
  );
}

/**
 * Puts a field's normal findings in, and only when the clinician clicks. An
 * empty field takes them at once; a field that already holds other text asks
 * first, inline, and keeps the text unless "Replace" is chosen. The control is
 * uncontrolled, so the insert raises an `input` event for the note's draft
 * keeper to save, like typing would.
 */
function NormalFindings({ controlId, label, text }: { controlId: string; label: string; text: string }) {
  const [confirming, setConfirming] = useState(false);
  const promptId = useId();
  const normalRef = useRef<HTMLButtonElement>(null);
  const replaceRef = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"replace" | "normal" | null>(null);

  useEffect(() => {
    if (focusNext.current === "replace") replaceRef.current?.focus();
    if (focusNext.current === "normal") normalRef.current?.focus();
    focusNext.current = null;
  }, [confirming]);

  const target = () =>
    document.getElementById(controlId) as HTMLInputElement | HTMLTextAreaElement | null;

  const insert = () => {
    const el = target();
    if (!el) return;
    el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    setConfirming(false);
    el.focus();
  };

  const onNormal = () => {
    const el = target();
    if (!el) return;
    const current = el.value.trim();
    if (current === "") insert();
    else if (current === text) el.focus();
    else {
      focusNext.current = "replace";
      setConfirming(true);
    }
  };

  const keep = () => {
    focusNext.current = "normal";
    setConfirming(false);
  };

  return (
    <div
      className="mt-[6px] flex flex-wrap items-center justify-end gap-x-2 gap-y-1"
      onKeyDown={(e) => {
        if (confirming && e.key === "Escape") {
          e.preventDefault();
          keep();
        }
      }}
    >
      {confirming ? (
        <>
          <span id={promptId} className="text-[12px] leading-[16px] text-ink-2">
            Replace the text in {label} with the normal findings?
          </span>
          <Button
            ref={replaceRef}
            type="button"
            size="sm"
            variant="secondary"
            aria-describedby={promptId}
            onClick={insert}
          >
            Replace
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={keep}>
            Keep my text
          </Button>
        </>
      ) : (
        <Button
          ref={normalRef}
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Insert normal findings for ${label}`}
          title={text}
          onClick={onNormal}
        >
          Normal
        </Button>
      )}
    </div>
  );
}

// `collectTemplatePayload` deliberately does NOT live here. This module is a
// client boundary, and Next rewrites every export of a client module into a
// client reference — a server action calling it would throw at runtime.
// Import it from `@/lib/templates/payload` instead.
