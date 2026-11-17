import { templateSections, type ClinicalTemplate, type TemplateField } from "./types";
import { SPECIALTY_FIELD_KEY_PREFIX } from "./specialty-fields";

/**
 * Server-side checks on a templated note's values (Specialty EMR Phase 1),
 * run by every action that signs one (consultation, ward round, a nurse's
 * round note, the discharge summary) before anything is written. The form
 * asks the same in the browser; this holds a crafted post, or a browser
 * without validation, to the template:
 *
 * - a required field of the template must have a value;
 * - a number field must hold a number, a whole one where the template says
 *   so, within its `min` and `max`;
 * - a list (select) field must hold one of its options;
 * - a lens power (`format: "dioptre"`) must be a signed number in 0.25 steps
 *   within its range, and is stored as "+1.25", "-0.50" or "0.00";
 * - a posted key that is not a field of the template (in the form's mode) is
 *   dropped. The specialty's own fields (`sf_*`) pass through untouched, for
 *   `composeNotePayload` to check against the master.
 *
 * Refusals read as the specialty-field refusals do, so the clinician gets one
 * style of message, and the form keeps what was typed (the note's draft keeper
 * restores it after the redirect).
 */

export type TemplateCheck =
  | { ok: true; values: Record<string, string> }
  | { ok: false; error: string };

function listOf(labels: string[]): string {
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/** "+1.25", "-0.50", "0.00", or null when the text is not a power in 0.25 steps within the field's range. */
export function dioptreValue(raw: string, f: Pick<TemplateField, "min" | "max">): string | null {
  const text = raw.replace(/\s+/g, "").replace(/[−–]/g, "-");
  if (!/^[+-]?\d{1,2}(\.\d{1,2})?$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  if (Math.abs(n * 4 - Math.round(n * 4)) > 1e-9) return null;
  if (f.min !== undefined && n < f.min) return null;
  if (f.max !== undefined && n > f.max) return null;
  if (n === 0) return "0.00";
  return `${n > 0 ? "+" : "-"}${Math.abs(n).toFixed(2)}`;
}

const signed = (n: number) => (n > 0 ? `+${n.toFixed(2)}` : n < 0 ? `−${Math.abs(n).toFixed(2)}` : "0.00");

/** Why this value does not fit this field, or null when it does. The value is non-empty and trimmed. */
function problemWith(f: TemplateField, v: string): string | null {
  if (f.type === "number") {
    const n = Number(v);
    if (!Number.isFinite(n)) return `${f.label} must be a number.`;
    if (f.integer && !Number.isInteger(n)) return `${f.label} must be a whole number.`;
    if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) {
      if (f.min !== undefined && f.max !== undefined) return `${f.label} must be between ${f.min} and ${f.max}.`;
      return f.min !== undefined ? `${f.label} must be at least ${f.min}.` : `${f.label} must be at most ${f.max}.`;
    }
    return null;
  }
  if (f.type === "select") {
    return (f.options ?? []).includes(v) ? null : `Choose ${f.label} from its list.`;
  }
  if (f.format === "dioptre" && dioptreValue(v, f) === null) {
    const range =
      f.min !== undefined && f.max !== undefined ? ` from ${signed(f.min)} to ${signed(f.max)}` : "";
    return `${f.label} must be a lens power${range} in steps of 0.25.`;
  }
  return null;
}

/**
 * The template values a signed note keeps, or the reason it is refused.
 *
 * `posted` is what `collectTemplatePayload` read from the form (trimmed, empty
 * values dropped). `requireFields` false skips only the required check (a post
 * that carries no note form at all, e.g. Advise Admission on a signed note).
 * `action` finishes the "Enter … before …" sentence.
 */
export function checkTemplateValues(
  template: ClinicalTemplate,
  mode: "consult" | "round",
  posted: Record<string, string>,
  { requireFields = true, action = "signing" }: { requireFields?: boolean; action?: string } = {}
): TemplateCheck {
  const fields = templateSections(template, mode).flatMap((s) => s.fields);
  const values: Record<string, string> = {};
  const problems: string[] = [];
  for (const f of fields) {
    const v = posted[f.key];
    if (typeof v !== "string" || v === "") continue;
    const problem = problemWith(f, v);
    if (problem) problems.push(problem);
    else values[f.key] = f.format === "dioptre" ? (dioptreValue(v, f) ?? v) : v;
  }
  if (requireFields) {
    const missing = fields.filter((f) => f.required && !posted[f.key]).map((f) => f.label);
    if (missing.length > 0) {
      problems.unshift(
        `Enter ${listOf(missing)} before ${action}: ${missing.length === 1 ? "it is" : "they are"} required.`
      );
    }
  }
  if (problems.length > 0) return { ok: false, error: problems.join(" ") };
  return { ok: true, values };
}

/**
 * The posted values a note's specialty fields own (`sf_*`), passed on as they
 * came for `composeNotePayload` to check against the specialty master.
 */
export function specialtyValues(posted: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(posted).filter(([k]) => k.startsWith(SPECIALTY_FIELD_KEY_PREFIX)));
}
