import type { ClinicalTemplate } from "./types";
import generalMedicine from "./general-medicine.json";
import orthopaedics from "./orthopaedics.json";
import obstetricsGynaecology from "./obstetrics-gynaecology.json";
import paediatrics from "./paediatrics.json";
import { DISCHARGE_TEMPLATE, DISCHARGE_TEMPLATE_KEY } from "./discharge-summary";
import { DEPARTMENT_TEMPLATE, type Department } from "@/lib/constants";

const TEMPLATES: Record<string, ClinicalTemplate> = {
  "general-medicine": generalMedicine as ClinicalTemplate,
  orthopaedics: orthopaedics as ClinicalTemplate,
  "obstetrics-gynaecology": obstetricsGynaecology as ClinicalTemplate,
  paediatrics: paediatrics as ClinicalTemplate,
  // Not department-scoped — registered so a saved discharge note resolves its
  // title anywhere a screen looks up `clinical_note.templateKey`.
  [DISCHARGE_TEMPLATE_KEY]: DISCHARGE_TEMPLATE,
};

export function getTemplate(key: string): ClinicalTemplate {
  const t = TEMPLATES[key];
  if (!t) throw new Error(`Unknown clinical template: ${key}`);
  return t;
}

export function getTemplateForDepartment(department: string): ClinicalTemplate {
  const key = DEPARTMENT_TEMPLATE[department as Department] ?? "general-medicine";
  return getTemplate(key);
}

export * from "./types";
export * from "./discharge-summary";
