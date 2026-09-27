"use client";

import { templateSections, type ClinicalTemplate } from "@/lib/templates/types";
import { FIELD_PREFIX } from "@/lib/templates/payload";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";

/**
 * The one generic renderer that reads a template's sections and fields (§3).
 * All four specialties render through this — there is no per-specialty form
 * component anywhere in the app.
 *
 * Fields post as plain form inputs named `f_<key>`; the server action collects
 * them back into `clinical_note.payload`.
 */
export function TemplateForm({
  template,
  mode = "consult",
  initial,
}: {
  template: ClinicalTemplate;
  mode?: "consult" | "round";
  initial?: Record<string, string>;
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
            {section.fields.map((f) => {
              const name = `${FIELD_PREFIX}${f.key}`;
              const value = initial?.[f.key] ?? f.default ?? "";
              return (
                <Field key={f.key} label={f.label} required={f.required} span={f.span ?? 6}>
                  {f.type === "textarea" ? (
                    <Textarea
                      name={name}
                      defaultValue={value}
                      required={f.required}
                      placeholder={f.placeholder}
                      rows={3}
                    />
                  ) : f.type === "select" ? (
                    <Select name={name} defaultValue={value} required={f.required}>
                      <option value="">Select…</option>
                      {(f.options ?? []).map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      name={name}
                      type={f.type === "number" ? "number" : "text"}
                      defaultValue={value}
                      required={f.required}
                      placeholder={f.placeholder}
                    />
                  )}
                </Field>
              );
            })}
          </FieldGrid>
        </section>
      ))}
    </div>
  );
}

// `collectTemplatePayload` deliberately does NOT live here. This module is a
// client boundary, and Next rewrites every export of a client module into a
// client reference — a server action calling it would throw at runtime.
// Import it from `@/lib/templates/payload` instead.
