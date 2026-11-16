import { dioptreValue } from "@/lib/templates/validate";

/**
 * Refraction (migration 0021; Specialty EMR Phase 3): the values a refraction
 * work-up takes, the server's checks on them, and how a recorded refraction
 * fills the ophthalmology note's matching fields when the doctor asks it to.
 * Pure (no server imports): the queue's form, recordRefraction and the
 * consultation's "Copy into the note" read the same rules.
 */

/** Snellen visual acuity (6 m), then counting fingers, hand movements, perception of light, no perception of light. */
export const VA_OPTIONS = [
  "6/5", "6/6", "6/9", "6/12", "6/18", "6/24", "6/36", "6/60",
  "5/60", "4/60", "3/60", "2/60", "1/60", "CF", "HM", "PL", "NPL",
] as const;

/** How the eye pressure was measured. */
export const IOP_METHODS = [
  "Goldmann applanation",
  "Non-contact tonometry",
  "Rebound tonometry",
  "Perkins applanation",
  "Schiotz indentation",
  "Digital (finger) tension",
] as const;

/** The eyes, as the forms and screens name them. */
export const EYES = [
  { key: "od", label: "Right Eye (OD)" },
  { key: "os", label: "Left Eye (OS)" },
] as const;

/** Ranges the app accepts (the database CHECKs are wider: sphere and cylinder +/-30, add 0 to +10). */
export const REFRACTION_LIMITS = {
  sphere: { min: -20, max: 20 },
  cylinder: { min: -10, max: 10 },
  add: { min: 0, max: 4 },
  axis: { min: 0, max: 180 },
  iop: { min: 0, max: 80 },
} as const;

/** One refraction as recordRefraction writes it (a column per value; null when not measured). */
export type RefractionValues = {
  odUnaidedVa: string | null;
  osUnaidedVa: string | null;
  odPinholeVa: string | null;
  osPinholeVa: string | null;
  odSphere: string | null;
  osSphere: string | null;
  odCylinder: string | null;
  osCylinder: string | null;
  odAxis: number | null;
  osAxis: number | null;
  odAdd: string | null;
  osAdd: string | null;
  odBcva: string | null;
  osBcva: string | null;
  iopOd: number | null;
  iopOs: number | null;
  iopMethod: string | null;
  notes: string | null;
};

/** The form's field names, one per value (`od_sphere`, `iop_od`, ...). */
export const REFRACTION_FIELDS = {
  odUnaidedVa: "od_unaided_va",
  osUnaidedVa: "os_unaided_va",
  odPinholeVa: "od_pinhole_va",
  osPinholeVa: "os_pinhole_va",
  odSphere: "od_sphere",
  osSphere: "os_sphere",
  odCylinder: "od_cylinder",
  osCylinder: "os_cylinder",
  odAxis: "od_axis",
  osAxis: "os_axis",
  odAdd: "od_add",
  osAdd: "os_add",
  odBcva: "od_bcva",
  osBcva: "os_bcva",
  iopOd: "iop_od",
  iopOs: "iop_os",
  iopMethod: "iop_method",
  notes: "notes",
} as const satisfies Record<keyof RefractionValues, string>;

export const NOTES_MAX = 500;

const eyeLabel = (k: string) => (k.startsWith("od") || k.endsWith("Od") ? "Right Eye (OD)" : "Left Eye (OS)");

/**
 * The values to record, or why the reading is refused (nothing is written):
 * a visual acuity from its list, powers in 0.25 steps within range, an axis
 * 0 to 180 (needed with a cylinder), a pressure 0 to 80 mmHg (whole), a
 * method only with a pressure, at least one reading.
 */
export function readRefraction(
  get: (name: string) => string
): { ok: true; values: RefractionValues } | { ok: false; error: string } {
  const problems: string[] = [];
  const text = (name: string) => get(name).replace(/\s+/g, " ").trim();

  const va = (name: string, label: string): string | null => {
    const v = text(name);
    if (!v) return null;
    if (!(VA_OPTIONS as readonly string[]).includes(v)) problems.push(`Choose ${label} from its list.`);
    return v;
  };
  const power = (name: string, label: string, r: { min: number; max: number }): string | null => {
    const v = text(name);
    if (!v) return null;
    const p = dioptreValue(v, r);
    if (p === null) {
      const sign = (n: number) => (n > 0 ? `+${n.toFixed(2)}` : n < 0 ? `−${Math.abs(n).toFixed(2)}` : "0.00");
      problems.push(`${label} must be a lens power from ${sign(r.min)} to ${sign(r.max)} in steps of 0.25.`);
    }
    return p;
  };
  const whole = (name: string, label: string, r: { min: number; max: number }, unit: string): number | null => {
    const v = text(name);
    if (!v) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < r.min || n > r.max) {
      problems.push(`${label} must be a whole number from ${r.min} to ${r.max}${unit}.`);
      return null;
    }
    return n;
  };

  const values: RefractionValues = {
    odUnaidedVa: va("od_unaided_va", "Unaided VA, Right Eye (OD)"),
    osUnaidedVa: va("os_unaided_va", "Unaided VA, Left Eye (OS)"),
    odPinholeVa: va("od_pinhole_va", "Pinhole VA, Right Eye (OD)"),
    osPinholeVa: va("os_pinhole_va", "Pinhole VA, Left Eye (OS)"),
    odSphere: power("od_sphere", "Sphere, Right Eye (OD)", REFRACTION_LIMITS.sphere),
    osSphere: power("os_sphere", "Sphere, Left Eye (OS)", REFRACTION_LIMITS.sphere),
    odCylinder: power("od_cylinder", "Cylinder, Right Eye (OD)", REFRACTION_LIMITS.cylinder),
    osCylinder: power("os_cylinder", "Cylinder, Left Eye (OS)", REFRACTION_LIMITS.cylinder),
    odAxis: whole("od_axis", "Axis, Right Eye (OD)", REFRACTION_LIMITS.axis, " degrees"),
    osAxis: whole("os_axis", "Axis, Left Eye (OS)", REFRACTION_LIMITS.axis, " degrees"),
    odAdd: power("od_add", "Near Add, Right Eye (OD)", REFRACTION_LIMITS.add),
    osAdd: power("os_add", "Near Add, Left Eye (OS)", REFRACTION_LIMITS.add),
    odBcva: va("od_bcva", "Best Corrected VA, Right Eye (OD)"),
    osBcva: va("os_bcva", "Best Corrected VA, Left Eye (OS)"),
    iopOd: whole("iop_od", "IOP, Right Eye (OD)", REFRACTION_LIMITS.iop, " mmHg"),
    iopOs: whole("iop_os", "IOP, Left Eye (OS)", REFRACTION_LIMITS.iop, " mmHg"),
    iopMethod: text("iop_method") || null,
    notes: text("notes") || null,
  };

  if (values.iopMethod && !(IOP_METHODS as readonly string[]).includes(values.iopMethod)) {
    problems.push("Choose the IOP method from its list.");
  }
  if (values.iopMethod && values.iopOd === null && values.iopOs === null && !text("iop_od") && !text("iop_os")) {
    problems.push("Enter the eye pressure the IOP method was used for, or leave the method empty.");
  }
  // A cylinder other than plano needs its axis.
  for (const [cyl, axis] of [["odCylinder", "odAxis"], ["osCylinder", "osAxis"]] as const) {
    const c = values[cyl];
    if (c && Number(c) !== 0 && values[axis] === null && !text(REFRACTION_FIELDS[axis])) {
      problems.push(`Enter the axis with the cylinder, ${eyeLabel(cyl)}.`);
    }
  }
  if (values.notes && values.notes.length > NOTES_MAX) problems.push(`Keep the note to ${NOTES_MAX} characters.`);

  const readings = (Object.keys(values) as (keyof RefractionValues)[]).filter(
    (k) => k !== "iopMethod" && k !== "notes" && values[k] !== null
  );
  if (problems.length === 0 && readings.length === 0) {
    return { ok: false, error: "Nothing was recorded. Enter at least one reading: a visual acuity, a power or an eye pressure." };
  }
  if (problems.length > 0) return { ok: false, error: `Not recorded. ${problems.join(" ")}` };
  return { ok: true, values };
}

/** A stored power ("1.25", "-0.50") as the note writes it: "+1.25", "-0.50", "0.00". */
export function powerText(v: string | null): string | null {
  if (v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return n === 0 ? "0.00" : `${n > 0 ? "+" : "-"}${Math.abs(n).toFixed(2)}`;
}

/** A recorded refraction as the stored row gives it (powers as numeric text). */
export type RefractionRow = RefractionValues & { recordedAt: Date };

/**
 * The ophthalmology note's fields a recorded refraction fills, by field key
 * (the template's `od_unaided_va`, `od_sphere`, `od_iop` ...). Only what was
 * measured; offered on the consultation as "Copy into the note", never put in
 * by itself (owner decision: nothing clinical goes in a note unless the
 * clinician typed it or chose it).
 */
export function notePrefill(r: RefractionValues): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (key: string, v: string | number | null) => {
    if (v !== null && v !== "") out[key] = String(v);
  };
  put("od_unaided_va", r.odUnaidedVa);
  put("os_unaided_va", r.osUnaidedVa);
  put("od_pinhole_va", r.odPinholeVa);
  put("os_pinhole_va", r.osPinholeVa);
  put("od_bcva", r.odBcva);
  put("os_bcva", r.osBcva);
  put("od_sphere", powerText(r.odSphere));
  put("os_sphere", powerText(r.osSphere));
  put("od_cylinder", powerText(r.odCylinder));
  put("os_cylinder", powerText(r.osCylinder));
  put("od_axis", r.odAxis);
  put("os_axis", r.osAxis);
  put("od_add", powerText(r.odAdd));
  put("os_add", powerText(r.osAdd));
  put("od_iop", r.iopOd);
  put("os_iop", r.iopOs);
  put("iop_method", r.iopMethod);
  return out;
}

/** The template key whose consultations take a refraction (the eye clinic's). */
export const REFRACTION_TEMPLATE_KEY = "ophthalmology";
