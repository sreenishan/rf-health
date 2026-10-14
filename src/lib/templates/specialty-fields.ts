/**
 * Specialty fields: clinical fields an administrator adds to a specialty in
 * Masters, Specialties (for example "Ejection fraction" for Cardiology). They
 * are data on the specialty row (`specialty.template_fields`), never code, and
 * a note form shows the active ones in a section of their own, titled with the
 * specialty's name, after its template's sections.
 *
 * A field is never deleted, only deactivated, and its key is never reused, so a
 * value saved under a key always means what it meant. On top of that every
 * note that carries specialty fields keeps a snapshot of the definitions it was
 * written with (`_fields` in its payload), and is always read back through that
 * snapshot, whatever the specialty's configuration has become since.
 *
 * Pure functions and types only: the server action, the masters screen and the
 * client note form all import this module.
 */

export const SPECIALTY_FIELD_TYPES = ["text", "textarea", "number", "select"] as const;
export type SpecialtyFieldType = (typeof SPECIALTY_FIELD_TYPES)[number];

/** How the masters screen names each type. */
export const SPECIALTY_FIELD_TYPE_LABEL: Record<SpecialtyFieldType, string> = {
  text: "Short text",
  textarea: "Long text",
  number: "Number",
  select: "List (choose one)",
};

export interface SpecialtyField {
  /** "sf_" + a slug of the first label. Unique within the specialty, never reused. */
  key: string;
  label: string;
  type: SpecialtyFieldType;
  /** The choices of a select field, in order. */
  options?: string[];
  /** Shown after a number field's value, e.g. "%". */
  unit?: string;
  /** A note cannot be signed without it. */
  required: boolean;
  /** Inactive fields are no longer asked for; notes already written keep them. */
  active: boolean;
}

/** A field as a saved note keeps it: the definition it was written with. */
export type SnapshotField = Omit<SpecialtyField, "active">;

/** The specialty section of a note: its title (the specialty's name) and fields. */
export interface SpecialtySection<F extends SnapshotField = SpecialtyField> {
  title: string;
  fields: F[];
}

/** Every specialty field key starts with this, so it never collides with a template key. */
export const SPECIALTY_FIELD_KEY_PREFIX = "sf_";
/** Payload keys that hold the snapshot rather than a value. Values never start with "_". */
export const SNAPSHOT_FIELDS_KEY = "_fields";
export const SNAPSHOT_TITLE_KEY = "_specialty";

/**
 * The hidden form input that carries the specialty fields a note form showed,
 * exactly as they were drawn (see `shownFieldsValue`). The server compares them
 * with the master before it saves, so a value is never filed under a label or
 * unit the clinician did not see.
 */
export const SHOWN_FIELDS_INPUT = "specialtyFieldsShown";

export const FIELD_LIMITS = {
  /** Fields a note form asks for at once. */
  active: 30,
  /** Fields a specialty can ever have, active and inactive (they are never deleted). */
  total: 100,
  label: 60,
  unit: 16,
  option: 80,
  options: 30,
} as const;

/* ── Reading stored definitions ──────────────────────────────────────────── */

const isType = (t: unknown): t is SpecialtyFieldType =>
  typeof t === "string" && (SPECIALTY_FIELD_TYPES as readonly string[]).includes(t);

function readField(raw: unknown): SpecialtyField | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.key !== "string" || !r.key.startsWith(SPECIALTY_FIELD_KEY_PREFIX)) return null;
  if (typeof r.label !== "string" || !r.label.trim() || !isType(r.type)) return null;
  const field: SpecialtyField = {
    key: r.key,
    label: r.label,
    type: r.type,
    required: r.required === true,
    active: r.active !== false,
  };
  if (r.type === "select") {
    field.options = Array.isArray(r.options) ? r.options.filter((o): o is string => typeof o === "string") : [];
  }
  if (r.type === "number" && typeof r.unit === "string" && r.unit.trim()) field.unit = r.unit;
  return field;
}

/**
 * A specialty's stored fields, in master order. The column is jsonb, so it is
 * read defensively: anything malformed is skipped rather than trusted.
 */
export function parseSpecialtyFields(raw: unknown): SpecialtyField[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SpecialtyField[] = [];
  for (const item of raw) {
    const f = readField(item);
    if (f && !seen.has(f.key)) {
      seen.add(f.key);
      out.push(f);
    }
  }
  return out;
}

/**
 * The specialty section a saved note was written with, from its own snapshot,
 * or null for a note without one (every note written before specialty fields
 * existed, and every note of a specialty without them).
 */
export function readFieldSnapshot(payload: Record<string, string>): SpecialtySection<SnapshotField> | null {
  const raw = payload?.[SNAPSHOT_FIELDS_KEY];
  if (typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const fields = parseSpecialtyFields(parsed).map(snapshotOf);
  if (fields.length === 0) return null;
  const title = payload[SNAPSHOT_TITLE_KEY];
  return { title: typeof title === "string" && title.trim() ? title : "Specialty fields", fields };
}

/** The definition a note keeps: everything but whether the field is still in use. */
export function snapshotOf(f: SpecialtyField | SnapshotField): SnapshotField {
  return {
    key: f.key,
    label: f.label,
    type: f.type,
    ...(f.type === "select" ? { options: f.options ?? [] } : {}),
    ...(f.type === "number" && f.unit ? { unit: f.unit } : {}),
    required: f.required,
  };
}

/** A saved value as a note reads: a number carries its unit ("35 %"). */
export function formatFieldValue(f: SnapshotField, value: string): string {
  return f.type === "number" && f.unit ? `${value} ${f.unit}` : value;
}

/** A field's label on a form: a number field names its unit, e.g. "Ejection fraction (%)". */
export function fieldFormLabel(f: SnapshotField): string {
  return f.type === "number" && f.unit ? `${f.label} (${f.unit})` : f.label;
}

/* ── Writing a note ──────────────────────────────────────────────────────── */

export type ComposedNote =
  | { ok: true; payload: Record<string, string>; hasValues: boolean }
  | { ok: false; error: string };

const listOf = (labels: string[]) =>
  labels.length <= 1 ? (labels[0] ?? "") : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;

/** The value of the hidden `SHOWN_FIELDS_INPUT`: the definitions a form draws, as drawn. */
export function shownFieldsValue(fields: SnapshotField[]): string {
  return JSON.stringify(fields.map(snapshotOf));
}

/**
 * The specialty fields a submitted note form showed, read back from its
 * `SHOWN_FIELDS_INPUT`. Empty when the form showed none (or posted nothing
 * readable, which is then treated the same way).
 */
export function readShownFields(raw: string): SnapshotField[] {
  if (!raw) return [];
  try {
    return parseSpecialtyFields(JSON.parse(raw)).map(snapshotOf);
  } catch {
    return [];
  }
}

/** Do two definitions mean the same thing to a reader: label, type, unit and list? */
function sameMeaning(a: SnapshotField, b: SnapshotField): boolean {
  return (
    a.type === b.type &&
    a.label === b.label &&
    (a.unit ?? "") === (b.unit ?? "") &&
    JSON.stringify(a.options ?? []) === JSON.stringify(b.options ?? [])
  );
}

/**
 * The payload a note is saved with, from the values its form posted (the
 * `f_*` inputs, already trimmed, empty ones dropped).
 *
 * `specialty` is the visit's specialty as the master holds it now: its name,
 * every field it has ever had, and whether its fields are asked for (only while
 * the specialty is active). `shown` is what the clinician's form drew (see
 * `readShownFields`).
 *
 * The note is refused, with a message and nothing written, when:
 * - the fields changed while the form was open: a field shown with a label,
 *   type, unit or list the master no longer gives it, or a field asked for now
 *   that the form did not show (the clinician checks the form again; the draft
 *   keeper puts back what was typed);
 * - a required field that is asked for is empty, a number field does not hold
 *   a number, or a list field holds something not on its list.
 *
 * A value is kept only for a field the form showed; keys starting with "_" are
 * reserved and never taken from the form. The snapshot holds exactly the
 * definitions the form showed (a field deactivated while the form was open
 * keeps what the clinician typed into it).
 */
export function composeNotePayload(
  posted: Record<string, string>,
  specialty: { title: string; fields: SpecialtyField[]; asked: boolean } | null,
  shown: SnapshotField[]
): ComposedNote {
  const payload: Record<string, string> = {};
  for (const [k, v] of Object.entries(posted)) {
    if (!k.startsWith("_") && !k.startsWith(SPECIALTY_FIELD_KEY_PREFIX)) payload[k] = v;
  }
  let hasValues = Object.keys(payload).length > 0;
  if (!specialty) {
    // The form drew fields the master no longer has under this specialty.
    if (shown.length > 0) {
      return { ok: false, error: "The specialty fields on this note changed while it was open. Check the note and sign again." };
    }
    return { ok: true, payload, hasValues };
  }

  const byKey = new Map(specialty.fields.map((f) => [f.key, f]));
  const asked = specialty.asked ? specialty.fields.filter((f) => f.active) : [];
  const shownKeys = new Set(shown.map((f) => f.key));
  const changed =
    shown.some((s) => {
      const now = byKey.get(s.key);
      return !now || !sameMeaning(snapshotOf(now), s);
    }) || asked.some((f) => !shownKeys.has(f.key));
  if (changed) {
    return {
      ok: false,
      error: `The ${specialty.title} fields changed while this note was open. Check them and sign again.`,
    };
  }

  // Every shown field is in the master with the same meaning (checked above).
  const used = shown.map((s) => byKey.get(s.key)!);
  const values: Record<string, string> = {};
  const problems: string[] = [];
  for (const f of used) {
    const v = posted[f.key];
    if (typeof v !== "string" || v === "") continue;
    if (f.type === "number" && !Number.isFinite(Number(v))) {
      problems.push(`${f.label} must be a number.`);
    } else if (f.type === "select" && !(f.options ?? []).includes(v)) {
      problems.push(`Choose ${f.label} from its list.`);
    } else {
      values[f.key] = v;
    }
  }

  // Missing means nothing was entered; a value that was entered but is not
  // acceptable is reported as such instead.
  const missing = asked.filter((f) => f.required && !posted[f.key]).map((f) => f.label);
  if (missing.length > 0) {
    problems.unshift(
      `Enter ${listOf(missing)} before signing: ${missing.length === 1 ? "it is" : "they are"} required in ${specialty.title} notes.`
    );
  }
  if (problems.length > 0) return { ok: false, error: problems.join(" ") };

  if (used.length > 0) {
    Object.assign(payload, values);
    payload[SNAPSHOT_TITLE_KEY] = specialty.title;
    payload[SNAPSHOT_FIELDS_KEY] = JSON.stringify(used.map(snapshotOf));
    hasValues ||= Object.keys(values).length > 0;
  }
  return { ok: true, payload, hasValues };
}

/* ── Editing a specialty's fields (Masters, Specialties) ─────────────────── */

export type FieldDraft = {
  label: string;
  type: SpecialtyFieldType;
  unit: string;
  /** One option per line. */
  optionsText: string;
  required: boolean;
  active: boolean;
};

type Edited = { ok: true; fields: SpecialtyField[]; field: SpecialtyField } | { ok: false; error: string };

/** "Ejection fraction" → "sf_ejection_fraction", suffixed until no field has ever used it. */
export function fieldKeyFor(label: string, fields: SpecialtyField[]): string {
  const slug =
    label
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40)
      .replace(/_+$/, "") || "field";
  const taken = new Set(fields.map((f) => f.key));
  const base = `${SPECIALTY_FIELD_KEY_PREFIX}${slug}`;
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** The label, unit and options as stored, or the reason they cannot be. */
function cleanDraft(
  draft: Omit<FieldDraft, "type">,
  type: SpecialtyFieldType
): { ok: true; label: string; unit?: string; options?: string[] } | { ok: false; error: string } {
  const label = draft.label.replace(/\s+/g, " ").trim();
  if (!label) return { ok: false, error: "Enter the field's label." };
  if (label.length > FIELD_LIMITS.label) return { ok: false, error: `Keep the label to ${FIELD_LIMITS.label} characters.` };

  let unit: string | undefined;
  if (type === "number") {
    unit = draft.unit.replace(/\s+/g, " ").trim() || undefined;
    if (unit && unit.length > FIELD_LIMITS.unit) return { ok: false, error: `Keep the unit to ${FIELD_LIMITS.unit} characters.` };
  }

  let options: string[] | undefined;
  if (type === "select") {
    const seen = new Set<string>();
    options = [];
    for (const line of draft.optionsText.split(/\r?\n/)) {
      const o = line.replace(/\s+/g, " ").trim();
      if (!o || seen.has(o.toLowerCase())) continue;
      seen.add(o.toLowerCase());
      options.push(o);
    }
    if (options.length < 2) return { ok: false, error: "A list field needs at least two options, one per line." };
    if (options.length > FIELD_LIMITS.options) return { ok: false, error: `A list field can have at most ${FIELD_LIMITS.options} options.` };
    if (options.some((o) => o.length > FIELD_LIMITS.option)) return { ok: false, error: `Keep each option to ${FIELD_LIMITS.option} characters.` };
  }
  return { ok: true, label, unit, options };
}

const activeCount = (fields: SpecialtyField[]) => fields.filter((f) => f.active).length;

function labelClash(fields: SpecialtyField[], label: string, exceptKey?: string): boolean {
  const l = label.toLowerCase();
  return fields.some((f) => f.active && f.key !== exceptKey && f.label.toLowerCase() === l);
}

/** Add a field at the end of the specialty's list. New fields are active. */
export function addSpecialtyField(fields: SpecialtyField[], draft: FieldDraft): Edited {
  if (!isType(draft.type)) return { ok: false, error: "Choose the field's type." };
  const clean = cleanDraft(draft, draft.type);
  if (!clean.ok) return clean;
  if (fields.length >= FIELD_LIMITS.total) {
    return { ok: false, error: `This specialty already has ${FIELD_LIMITS.total} fields, active and inactive. No more can be added.` };
  }
  if (activeCount(fields) >= FIELD_LIMITS.active) {
    return { ok: false, error: `A note can ask for at most ${FIELD_LIMITS.active} specialty fields. Deactivate one first.` };
  }
  if (labelClash(fields, clean.label)) return { ok: false, error: `This specialty already has an active field named "${clean.label}".` };

  const field: SpecialtyField = {
    key: fieldKeyFor(clean.label, fields),
    label: clean.label,
    type: draft.type,
    ...(clean.options ? { options: clean.options } : {}),
    ...(clean.unit ? { unit: clean.unit } : {}),
    required: draft.required,
    active: true,
  };
  return { ok: true, fields: [...fields, field], field };
}

/**
 * Change a field's label, unit (number fields), options (list fields),
 * whether it is required, and whether it is active. Its key and type never
 * change: saved values are filed under the key and read as that type.
 */
export function updateSpecialtyField(fields: SpecialtyField[], key: string, draft: Omit<FieldDraft, "type">): Edited {
  const current = fields.find((f) => f.key === key);
  if (!current) return { ok: false, error: "That field is no longer on this specialty." };
  const clean = cleanDraft(draft, current.type);
  if (!clean.ok) return clean;
  if (draft.active && !current.active && activeCount(fields) >= FIELD_LIMITS.active) {
    return { ok: false, error: `A note can ask for at most ${FIELD_LIMITS.active} specialty fields. Deactivate one first.` };
  }
  if (draft.active && labelClash(fields, clean.label, key)) {
    return { ok: false, error: `This specialty already has an active field named "${clean.label}".` };
  }
  const field: SpecialtyField = {
    key: current.key,
    label: clean.label,
    type: current.type,
    ...(clean.options ? { options: clean.options } : {}),
    ...(clean.unit ? { unit: clean.unit } : {}),
    required: draft.required,
    active: draft.active,
  };
  return { ok: true, fields: fields.map((f) => (f.key === key ? field : f)), field };
}

/** Swap a field with its neighbour above or below. Null when it cannot move that way. */
export function moveSpecialtyField(fields: SpecialtyField[], key: string, direction: "up" | "down"): SpecialtyField[] | null {
  const i = fields.findIndex((f) => f.key === key);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i === -1 || j < 0 || j >= fields.length) return null;
  const next = [...fields];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
