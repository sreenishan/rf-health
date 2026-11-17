"use client";

import { useEffect, useId, useRef, useState } from "react";
import { templateSections, type ClinicalTemplate, type TemplateField } from "@/lib/templates/types";
import { FIELD_PREFIX } from "@/lib/templates/payload";
import {
  SHOWN_FIELDS_INPUT,
  fieldFormLabel,
  shownFieldsValue,
  type SpecialtyField,
  type SpecialtySection,
} from "@/lib/templates/specialty-fields";
import { Button } from "@/components/ui/button";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

/**
 * The one generic renderer that reads a template's sections and fields (§3).
 * Every specialty renders through this — there is no per-specialty form
 * component anywhere in the app.
 *
 * Fields post as plain form inputs named `f_<key>`; the server action collects
 * them back into `clinical_note.payload`.
 *
 * A new note starts empty (owner decision): nothing clinical is in it unless
 * the clinician types it or chooses it, and there is deliberately no way to
 * pass a starting value. A field with normal findings offers a "Normal" button
 * that puts them in on a click, and asks first before replacing text already
 * there. What is already on the patient's chart is offered by the screen
 * itself, outside the form fields (the discharge summary's "On the chart" list).
 *
 * `specialty` adds the specialty's own fields (Masters, Specialties) as a last
 * section titled with its name. They post as `f_sf_<slug>`, like any field,
 * and the definitions drawn post with them (`SHOWN_FIELDS_INPUT`) so the server
 * can refuse a note whose fields changed while it was open.
 */
export function TemplateForm({
  template,
  mode = "consult",
  specialty,
}: {
  template: ClinicalTemplate;
  mode?: "consult" | "round";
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
          <h3 className="mb-2.5 text-micro font-semibold uppercase tracking-wide text-ink-3">
            {section.title}
          </h3>
          <FieldGrid>
            {section.fields.map((f) => (
              <TemplateControl key={f.key} field={f} />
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
          <h3 className="mb-2.5 text-micro font-semibold uppercase tracking-wide text-ink-3">
            {specialty.title}
          </h3>
          <input type="hidden" name={SHOWN_FIELDS_INPUT} value={shownFieldsValue(specialty.fields)} />
          <FieldGrid>
            {specialty.fields.map((f) => (
              <TemplateControl key={f.key} field={asTemplateField(f)} />
            ))}
          </FieldGrid>
        </section>
      )}
    </div>
  );
}

/** A specialty field drawn like a template field: the label names a number's unit. */
function asTemplateField(f: SpecialtyField): TemplateField {
  const span = f.type === "textarea" ? 12 : f.type === "text" ? 6 : 4;
  return {
    key: f.key,
    label: fieldFormLabel(f),
    type: f.type,
    span,
    formSpan: f.type === "select" ? choiceSpan(f.options ?? [], span) : undefined,
    options: f.options,
    required: f.required,
  };
}

/**
 * The columns a specialty select takes in the note form, so its longest choice
 * shows whole in the narrowest note column (about 487px of fields at 1280px; a
 * closed select cannot wrap). Set by the choice's length, since the choices
 * are the Masters' own words: up to 12 characters fit a third of the row, up
 * to 24 half, anything longer takes the whole row.
 */
function choiceSpan(options: string[], span: number): number {
  const longest = Math.max("Select…".length, ...options.map((o) => o.length));
  return Math.max(span, longest <= 12 ? 4 : longest <= 24 ? 6 : 12);
}

/**
 * One labelled control, with the "Normal" button when the field offers normal
 * findings. Every control starts empty.
 */
function TemplateControl({ field: f }: { field: TemplateField }) {
  const id = useId();
  const name = `${FIELD_PREFIX}${f.key}`;
  const textual = f.type === "text" || f.type === "textarea";
  const normal = f.normalText && textual ? f.normalText : undefined;

  const control =
    f.type === "textarea" ? (
      <Textarea
        id={id}
        name={name}
        required={f.required}
        placeholder={f.placeholder}
        // A template's placeholder is a prompt, never an example value (UI-B2-PREFILL, UI-03).
        className={PROMPT_PLACEHOLDER}
        rows={3}
      />
    ) : f.type === "select" ? (
      <Select id={id} name={name} defaultValue="" required={f.required}>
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
        // Any decimal: an ejection fraction or a weight is rarely a whole number
        // (a count or a score the template marks whole). The range is the
        // template's, checked again by the server when the note is signed.
        step={f.type === "number" ? (f.integer ? "1" : "any") : undefined}
        min={f.type === "number" ? f.min : undefined}
        max={f.type === "number" ? f.max : undefined}
        inputMode={f.type === "number" ? "decimal" : undefined}
        required={f.required}
        placeholder={f.placeholder}
        className={PROMPT_PLACEHOLDER}
      />
    );

  return (
    // The form's own width when the template sets one (`formSpan`): a prompt or
    // a choice that needs more room than the printed note's `span` is never cut.
    <Field label={f.label} required={f.required} span={f.formSpan ?? f.span ?? 6} htmlFor={id}>
      {normal ? (
        <>
          {control}
          <InsertText
            controlId={id}
            text={normal}
            buttonText="Normal"
            buttonLabel={`Insert normal findings for ${f.label}`}
            title={normal}
            prompt={`Replace the text in ${f.label} with the normal findings?`}
          />
        </>
      ) : (
        control
      )}
    </Field>
  );
}

/**
 * Puts a text into a field (its normal findings), and only when the clinician
 * clicks. An empty field takes it at once; a field
 * that already holds other text asks first, inline, and keeps the text unless
 * "Replace" is chosen. The control is uncontrolled, so the insert raises an
 * `input` event for the note's draft keeper to save, like typing would.
 */
function InsertText({
  controlId,
  text,
  buttonText,
  buttonLabel,
  prompt,
  title,
  describedBy,
}: {
  controlId: string;
  text: string;
  buttonText: string;
  buttonLabel: string;
  prompt: string;
  title?: string;
  describedBy?: string;
}) {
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
          <span id={promptId} className="text-caption text-ink-2">
            {prompt}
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
          aria-label={buttonLabel}
          aria-describedby={describedBy}
          title={title}
          onClick={onNormal}
        >
          {buttonText}
        </Button>
      )}
    </div>
  );
}

// `collectTemplatePayload` deliberately does NOT live here. This module is a
// client boundary, and Next rewrites every export of a client module into a
// client reference — a server action calling it would throw at runtime.
// Import it from `@/lib/templates/payload` instead.
