import type { ClinicalTemplate } from "./types";

/**
 * The discharge summary, expressed as a template so it renders through the same
 * generic <TemplateForm> / <TemplateView> as every clinical note and
 * `clinical_note.payload` keeps one uniform shape across the app.
 *
 * It lives here rather than beside the doctor's screens so that
 * `getTemplate("discharge-summary")` resolves from anywhere — the bed board and
 * bill history both render note titles by looking a key up in the registry.
 *
 * Kept as TypeScript rather than JSON because it applies to every department,
 * whereas the four specialty files are per-department data.
 */

export const DISCHARGE_TEMPLATE_KEY = "discharge-summary";

export const DISCHARGE_TEMPLATE: ClinicalTemplate = {
  key: DISCHARGE_TEMPLATE_KEY,
  department: "All",
  title: "Discharge Summary",
  sections: [
    {
      title: "Diagnosis & Treatment",
      fields: [
        {
          key: "diagnosis",
          label: "Final Diagnosis",
          type: "textarea",
          span: 12,
          required: true,
          placeholder: "e.g. Dengue fever with thrombocytopenia, recovered",
        },
        {
          key: "procedures",
          label: "Procedures / Surgery Performed",
          type: "textarea",
          span: 12,
          default: "Nil. Managed conservatively.",
        },
        {
          key: "course_in_hospital",
          label: "Course in Hospital",
          type: "textarea",
          span: 12,
          required: true,
          placeholder:
            "Day-by-day progress, response to treatment, investigations and their trend",
        },
      ],
    },
    {
      title: "At Discharge",
      fields: [
        {
          key: "condition_at_discharge",
          label: "Condition at Discharge",
          type: "textarea",
          span: 12,
          default:
            "Afebrile, haemodynamically stable, ambulant and tolerating orals. Vitals within normal limits.",
        },
        {
          key: "discharge_medication",
          label: "Discharge Medication",
          type: "textarea",
          span: 12,
          placeholder: "Drug, dose, frequency and duration, one per line",
        },
        {
          key: "follow_up_advice",
          label: "Follow-up Advice",
          type: "textarea",
          span: 12,
          default:
            "Review in OPD after 7 days with reports. Plenty of oral fluids, adequate rest. Report immediately if fever recurs, bleeding from any site, breathlessness or reduced urine output.",
        },
      ],
    },
  ],
};

/** Ordered field list — printed as titled blocks on the discharge summary (§7). */
export const DISCHARGE_FIELDS = DISCHARGE_TEMPLATE.sections.flatMap((s) => s.fields);
