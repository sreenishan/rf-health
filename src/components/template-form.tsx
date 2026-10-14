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
 * there. `fromChart` works the same way for what is already on the patient's
 * chart (the discharge summary's diagnosis and medication): it is shown beside
 * the field for reference, and goes into the field only through its
 * "Copy from chart" button.
 *
 * `specialty` adds the specialty's own fields (Masters, Specialties) as a last
 * section titled with its name. They post as `f_sf_<slug>`, like any field,
 * and the definitions drawn post with them (`SHOWN_FIELDS_INPUT`) so the server
 * can refuse a note whose fields changed while it was open.
 */
export function TemplateForm({
  template,
  mode = "consult",
  fromChart,
  specialty,
}: {
  template: ClinicalTemplate;
  mode?: "consult" | "round";
  fromChart?: Record<string, ChartReference>;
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
              <TemplateControl key={f.key} field={f} chart={fromChart?.[f.key]} />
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
  return {
    key: f.key,
    label: fieldFormLabel(f),
    type: f.type,
    span: f.type === "textarea" ? 12 : f.type === "text" ? 6 : 4,
    options: f.options,
    required: f.required,
  };
}

/**
 * Something already on the patient's chart that a field may take, e.g. the
 * consultation's diagnosis for the discharge summary's Final Diagnosis.
 * `source` names where it is from ("Provisional Diagnosis, consultation note").
 */
export type ChartReference = { source: string; text: string };

/**
 * One labelled control, with the "Normal" button when the field offers normal
 * findings and the chart's text when the screen offers one. Every control
 * starts empty.
 */
function TemplateControl({ field: f, chart }: { field: TemplateField; chart?: ChartReference }) {
  const id = useId();
  const chartTextId = useId();
  const name = `${FIELD_PREFIX}${f.key}`;
  const textual = f.type === "text" || f.type === "textarea";
  const normal = f.normalText && textual ? f.normalText : undefined;
  const fromChart = chart && textual && chart.text.trim() ? chart : undefined;

  const control =
    f.type === "textarea" ? (
      <Textarea
        id={id}
        name={name}
        required={f.required}
        placeholder={f.placeholder}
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
        // Any decimal: an ejection fraction or a weight is rarely a whole number.
        step={f.type === "number" ? "any" : undefined}
        inputMode={f.type === "number" ? "decimal" : undefined}
        required={f.required}
        placeholder={f.placeholder}
      />
    );

  return (
    <Field label={f.label} required={f.required} span={f.span ?? 6} htmlFor={id}>
      {normal || fromChart ? (
        <>
          {control}
          {normal && (
            <InsertText
              controlId={id}
              text={normal}
              buttonText="Normal"
              buttonLabel={`Insert normal findings for ${f.label}`}
              title={normal}
              prompt={`Replace the text in ${f.label} with the normal findings?`}
            />
          )}
          {fromChart && (
            <div className="mt-[6px] rounded-[8px] border border-line bg-surface-2 px-[10px] py-[8px]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                On the chart: {fromChart.source}
              </p>
              <p id={chartTextId} className="mt-[4px] whitespace-pre-wrap text-[12.5px] leading-[18px] text-ink-2">
                {fromChart.text}
              </p>
              <InsertText
                controlId={id}
                text={fromChart.text}
                buttonText="Copy from chart"
                buttonLabel={`Copy from the chart into ${f.label}`}
                describedBy={chartTextId}
                prompt={`Replace the text in ${f.label} with the text from the chart?`}
              />
            </div>
          )}
        </>
      ) : (
        control
      )}
    </Field>
  );
}

/**
 * Puts a text into a field (its normal findings, or text from the chart), and
 * only when the clinician clicks. An empty field takes it at once; a field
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
          <span id={promptId} className="text-[12px] leading-[16px] text-ink-2">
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
