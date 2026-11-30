import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  DISCHARGE_TEMPLATE,
  assertTemplateVersion,
  checkTemplateValues,
  firstVersionKeys,
  firstVersionTemplate,
  getTemplate,
  noteTemplateOptions,
  specialtyValues,
  templateHash,
  type ClinicalTemplate,
} from "../src/lib/templates";
import { TEMPLATE_VERSION_HASHES } from "../src/lib/templates/versions";
import { canonicalJson, sha256Hex } from "../src/lib/templates/version";
import { dioptreValue } from "../src/lib/templates/validate";
import { noteTemplateOf } from "../src/lib/templates/stored";
import { noteMode } from "../src/app/(app)/doctor/_lib/notes";

/**
 * Template versions and the server's checks on a templated note (Specialty EMR
 * Phase 1, migration 0019). Pure: no page, no server, no database.
 *
 * Every template carries a version, and the content hash of each version is
 * recorded in src/lib/templates/versions.ts. The registry refuses to load a
 * template whose content changed without a version bump, so a signed note's
 * definition (stored in clinical_template_version when it is signed) is always
 * the one the code called that version.
 */

const registered = (): ClinicalTemplate[] => [
  ...noteTemplateOptions().map((o) => getTemplate(o.key)),
  DISCHARGE_TEMPLATE,
];

test("the hash is SHA-256 of the canonical JSON, with object keys sorted", () => {
  expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  // Non-ASCII text is hashed as UTF-8.
  for (const text of ["−0.25 · 6/6", "x".repeat(200), canonicalJson(getTemplate("general-medicine"))]) {
    expect(sha256Hex(text)).toBe(createHash("sha256").update(text, "utf8").digest("hex"));
  }
  expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
});

test("every registered template has a version and matches the hash recorded for it", () => {
  const all = registered();
  expect(all.length).toBeGreaterThanOrEqual(6);
  for (const t of all) {
    expect(Number.isInteger(t.version) && t.version >= 1, `${t.key} version`).toBe(true);
    expect(TEMPLATE_VERSION_HASHES[t.key]?.[t.version], `${t.key} v${t.version} recorded`).toBe(templateHash(t));
    expect(() => assertTemplateVersion(t)).not.toThrow();
  }
});

test("the manifest keeps every earlier version: versions 1 to the current one each have a hash, all different", () => {
  const seen = new Set<string>();
  for (const t of registered()) {
    const recorded = TEMPLATE_VERSION_HASHES[t.key];
    expect(Object.keys(recorded).map(Number).sort((a, b) => a - b), t.key).toEqual(
      Array.from({ length: t.version }, (_, i) => i + 1)
    );
    for (const h of Object.values(recorded)) {
      expect(h, t.key).toMatch(/^[0-9a-f]{64}$/);
      expect(seen.has(h), `${t.key}: ${h} is used once`).toBe(false);
      seen.add(h);
    }
  }
  // No entry for a template the registry does not have.
  expect(Object.keys(TEMPLATE_VERSION_HASHES).sort()).toEqual(registered().map((t) => t.key).sort());
});

test("editing a template's content without bumping its version fails to load", () => {
  const t = structuredClone(getTemplate("general-medicine"));
  t.sections[0].fields[0].label = "Chief Complaints";
  expect(() => assertTemplateVersion(t)).toThrow(/changed without a version bump/);

  // A field added: the same.
  const added = structuredClone(getTemplate("general-medicine"));
  added.sections[0].fields.push({ key: "x_new", label: "New", type: "text" });
  expect(() => assertTemplateVersion(added)).toThrow(/changed without a version bump/);

  // Bumped, but the new hash not recorded: also refused, naming the hash to record.
  const bumped = { ...added, version: added.version + 1 };
  expect(() => assertTemplateVersion(bumped)).toThrow(/is not recorded/);
  // Recorded: accepted.
  expect(() =>
    assertTemplateVersion(bumped, { ...TEMPLATE_VERSION_HASHES, [bumped.key]: { [bumped.version]: templateHash(bumped) } })
  ).not.toThrow();

  // A missing or nonsense version.
  expect(() => assertTemplateVersion({ ...t, version: 0 })).toThrow(/whole-number version/);
});

/* ── The server's checks on a templated note ─────────────────────────────── */

const GM = () => getTemplate("general-medicine");

test("required fields of the template are asked for, by label", () => {
  const r = checkTemplateValues(GM(), "consult", { hopi: "Fever for three days." });
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.error).toBe("Enter Chief Complaint and Provisional Diagnosis before signing: they are required.");
  }
  const one = checkTemplateValues(GM(), "consult", { chief_complaint: "Fever." });
  expect(one.ok).toBe(false);
  if (!one.ok) expect(one.error).toBe("Enter Provisional Diagnosis before signing: it is required.");
  // Not asked when the post carries no note form (Advise Admission on a signed note).
  expect(checkTemplateValues(GM(), "consult", {}, { requireFields: false }).ok).toBe(true);
  // The discharge summary names its own action.
  const d = checkTemplateValues(DISCHARGE_TEMPLATE, "consult", { diagnosis: "Dengue fever." }, { action: "completing the discharge" });
  expect(d.ok).toBe(false);
  if (!d.ok) expect(d.error).toBe("Enter Course in Hospital before completing the discharge: it is required.");
});

test("a list value must be one of its options, and keys the template does not have are dropped", () => {
  const base = { chief_complaint: "Fever.", provisional_diagnosis: "Viral fever." };
  const bad = checkTemplateValues(GM(), "consult", { ...base, onset: "Explosive" });
  expect(bad.ok).toBe(false);
  if (!bad.ok) expect(bad.error).toBe("Choose Onset from its list.");

  const ok = checkTemplateValues(GM(), "consult", { ...base, onset: "Sudden", invented: "x", subjective: "round-only key" });
  expect(ok.ok).toBe(true);
  if (ok.ok) expect(ok.values).toEqual({ ...base, onset: "Sudden" });
});

test("a round note is checked against the round sections", () => {
  const r = checkTemplateValues(GM(), "round", { subjective: "Better today.", general_condition: "Stable", chief_complaint: "dropped" });
  expect(r.ok).toBe(true);
  if (r.ok) expect(r.values).toEqual({ subjective: "Better today.", general_condition: "Stable" });
  const bad = checkTemplateValues(GM(), "round", { general_condition: "Toxic" });
  expect(bad.ok).toBe(false);
});

test("numbers must be numbers, whole where the template says so, within its range", () => {
  const t: ClinicalTemplate = {
    key: "t",
    version: 1,
    department: "All",
    title: "T",
    sections: [
      {
        title: "S",
        fields: [
          { key: "score", label: "Pain Score", type: "number", min: 0, max: 10, integer: true },
          { key: "temp", label: "Temperature", type: "number", min: 30 },
          { key: "sph", label: "Sphere, Right Eye (OD)", type: "text", format: "dioptre", min: -20, max: 20 },
        ],
      },
    ],
  };
  const check = (v: Record<string, string>) => checkTemplateValues(t, "consult", v);
  expect(check({ score: "7" })).toEqual({ ok: true, values: { score: "7" } });
  expect(check({ score: "seven" })).toEqual({ ok: false, error: "Pain Score must be a number." });
  expect(check({ score: "7.5" })).toEqual({ ok: false, error: "Pain Score must be a whole number." });
  expect(check({ score: "11" })).toEqual({ ok: false, error: "Pain Score must be between 0 and 10." });
  expect(check({ temp: "20" })).toEqual({ ok: false, error: "Temperature must be at least 30." });
  // Lens powers: signed, 0.25 steps, within range; stored with sign and two decimals.
  expect(check({ sph: "1.25" })).toEqual({ ok: true, values: { sph: "+1.25" } });
  expect(check({ sph: "−0.5" })).toEqual({ ok: true, values: { sph: "-0.50" } });
  expect(check({ sph: "0" })).toEqual({ ok: true, values: { sph: "0.00" } });
  expect(check({ sph: "+1.30" }).ok).toBe(false);
  expect(check({ sph: "-20.25" }).ok).toBe(false);
  const bad = check({ sph: "plano" });
  expect(bad.ok).toBe(false);
  if (!bad.ok) expect(bad.error).toBe("Sphere, Right Eye (OD) must be a lens power from −20.00 to +20.00 in steps of 0.25.");
  // Several problems are reported together.
  const many = check({ score: "x", temp: "1" });
  expect(many.ok).toBe(false);
  if (!many.ok) expect(many.error).toBe("Pain Score must be a number. Temperature must be at least 30.");
});

test("dioptreValue reads the forms a clinician writes", () => {
  const r = { min: -20, max: 20 };
  expect(dioptreValue("+20.00", r)).toBe("+20.00");
  expect(dioptreValue("-20", r)).toBe("-20.00");
  expect(dioptreValue(" - 2.75 ", r)).toBe("-2.75");
  expect(dioptreValue("2.333", r)).toBeNull();
  expect(dioptreValue("1e1", r)).toBeNull();
  expect(dioptreValue("", r)).toBeNull();
});

test("the specialty's own fields pass through to be checked against the master", () => {
  expect(specialtyValues({ chief_complaint: "x", sf_ef: "35", _fields: "[]" })).toEqual({ sf_ef: "35" });
});

test("a signed note keeps its definition after the template changes; a note from before 0019 reads in version 1 of its key", () => {
  const current = getTemplate("orthopaedics");
  // The definition a note was signed in, as clinical_template_version stores it, before a later change of wording.
  const signedIn = structuredClone(current);
  signedIn.version = current.version - 1;
  signedIn.sections[0].fields[0].label = "Presenting Complaint (as signed)";
  const stored = new Map([[7, signedIn]]);
  expect(noteTemplateOf({ templateKey: "orthopaedics", templateVersionId: 7 }, stored, current).sections[0].fields[0].label).toBe(
    "Presenting Complaint (as signed)"
  );
  // Before 0019 (no stored definition): version 1, the definition it was written in, never the current version 2.
  for (const key of ["general-medicine", "orthopaedics", "obstetrics-gynaecology", "paediatrics"]) {
    const legacy = noteTemplateOf({ templateKey: key, templateVersionId: null }, stored, current);
    expect(legacy.version, key).toBe(1);
    expect(legacy, key).toBe(firstVersionTemplate(key));
    expect(templateHash(legacy), key).toBe(TEMPLATE_VERSION_HASHES[key][1]);
  }
  // OBG: an old note keeps its layout. Pedal oedema stays under General
  // Examination and fundal height, presentation and FHR under the obstetric
  // examination; version 2's Antenatal Visit section is for new notes only.
  const obg = noteTemplateOf({ templateKey: "obstetrics-gynaecology", templateVersionId: null }, stored, current);
  const sectionOf = (t: ClinicalTemplate, k: string) => t.sections.find((sec) => sec.fields.some((f) => f.key === k))?.title;
  expect(obg.sections.map((sec) => sec.title)).not.toContain("Antenatal Visit");
  expect(sectionOf(obg, "pedal_oedema")).toBe("General Examination");
  for (const k of ["fundal_height", "presentation", "fhr"]) expect(sectionOf(obg, k), k).toBe("Obstetric & Pelvic Examination");
  // A template with no older version (still at 1, or new since 0019 like Ophthalmology, the four of 0036 and the twelve of 0037): its current definition.
  for (const key of [
    "general-consultation",
    "ophthalmology",
    "cardiology",
    "ent",
    "general-surgery",
    "dermatology",
    "neurology",
    "nephrology",
    "gastroenterology",
    "pulmonology",
    "endocrinology",
    "rheumatology",
    "medical-oncology",
    "psychiatry",
    "urology",
    "dental",
    "anaesthesiology",
    "physiotherapy",
    "discharge-summary",
  ]) {
    expect(noteTemplateOf({ templateKey: key, templateVersionId: null }, stored, current), key).toBe(getTemplate(key));
  }
  // A key the code no longer has: the visit's template, or nothing when none is given.
  const fallback = getTemplate("general-consultation");
  expect(noteTemplateOf({ templateKey: "retired-template", templateVersionId: null }, stored, fallback)).toBe(fallback);
  expect(noteTemplateOf({ templateKey: "retired-template", templateVersionId: null }, stored)).toBeUndefined();
});

test("version 1 of every bumped template ships in code and hashes to its recorded version-1 entry", () => {
  const bumped = registered().filter((t) => t.version > 1).map((t) => t.key).sort();
  expect(bumped).toEqual(["general-medicine", "obstetrics-gynaecology", "orthopaedics", "paediatrics"]);
  expect(firstVersionKeys().sort()).toEqual(bumped);
  for (const key of bumped) {
    const v1 = firstVersionTemplate(key)!;
    expect(v1.version, key).toBe(1);
    expect(v1.key, key).toBe(key);
    expect(templateHash(v1), key).toBe(TEMPLATE_VERSION_HASHES[key][1]);
    expect(() => assertTemplateVersion(v1)).not.toThrow();
    // Version 1 had no draft-review header: it is exactly what ran before 0019.
    expect(v1.$comment, key).toBeUndefined();
  }
});

test("a legacy round note (no recorded mode) reads as a round in version 1, even where version 2 shares more keys with the consultation", () => {
  // Paediatrics version 2 added `feeding` to the consultation, a key its round note already had.
  const payload = { feeding: "Taking feeds well.", weight: "11.2", hydration: "Adequate", plan: "Continue." };
  const v1 = firstVersionTemplate("paediatrics")!;
  expect(noteMode(v1, payload)).toBe("round");
  // Judged against version 2 it would tie and read as a consultation: why a legacy note must read in version 1.
  expect(noteMode(getTemplate("paediatrics"), payload)).toBe("consult");
  // Read as noteTemplateOf resolves it (no stored definition): version 1, so a round.
  const resolved = noteTemplateOf({ templateKey: "paediatrics", templateVersionId: null }, new Map());
  expect(resolved && noteMode(resolved, payload)).toBe("round");
  // A recorded mode always wins.
  expect(noteMode(getTemplate("paediatrics"), { ...payload, _mode: "round" })).toBe("round");
});

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
/** Every .ts and .tsx file under a folder of the repository. */
const sources = (dir: string): string[] =>
  fs.readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    return e.isDirectory() ? sources(rel) : /\.tsx?$/.test(e.name) ? [rel] : [];
  });

test("every screen and print that reads a saved note resolves its template through noteTemplateOf", () => {
  // The screens and prints that show a signed note's fields.
  const readers = [
    "src/app/(app)/doctor/consult/[encounterId]/page.tsx",
    "src/app/(app)/doctor/inpatients/[admissionId]/page.tsx",
    "src/app/(print)/print/prescription/[encounterId]/page.tsx",
    "src/app/(print)/print/discharge-summary/[encounterId]/page.tsx",
    "src/app/(app)/mrd/_lib/data.ts",
    "src/components/ward-notes.tsx",
  ];
  for (const f of readers) {
    const src = read(f);
    expect(src, f).toMatch(/\bnoteTemplateOf\(/);
    expect(src, f).toMatch(/\bstoredTemplates\(/);
  }
  // Nowhere in the app is a saved note looked up by its key alone, or, when a
  // page picks a visit's consultation out of its notes, its mode judged
  // against the visit's template rather than its own.
  const app = [...sources("src/app"), ...sources("src/components")];
  expect(app.length).toBeGreaterThan(50);
  for (const f of app) {
    const src = read(f);
    expect(src.match(/findTemplate\(\s*\w+\.templateKey\s*\)/g) ?? [], f).toEqual([]);
    expect(src.match(/\.templateKey\s*===\s*\w+\.key\s*&&\s*noteMode\(\s*(?!noteTemplateOf\()/g) ?? [], f).toEqual([]);
  }
});

test("the version 2 templates only add fields: every key of their first version is still there", () => {
  // The keys version 1 had (src/lib/templates at Phase 1), which signed notes may carry.
  const V1: Record<string, string[]> = {
    orthopaedics: ["chief_complaint", "duration", "mechanism", "pain_score", "hopi", "affected_region", "side", "weight_bearing", "past_history", "inspection", "swelling", "deformity", "tenderness", "crepitus", "abnormal_mobility", "rom", "distal_nvs", "xray_findings", "other_imaging", "investigations", "provisional_diagnosis", "line_of_management", "immobilisation", "plan"],
    "obstetrics-gynaecology": ["chief_complaint", "duration", "visit_type", "obstetric_formula", "lmp", "edd", "gestational_age", "booking_status", "obstetric_history", "menstrual_history", "past_history", "general_condition", "pallor", "pedal_oedema", "cvs_rs", "fundal_height", "presentation", "fhr", "pa_findings", "ps_findings", "pv_findings", "investigations", "provisional_diagnosis", "plan"],
    paediatrics: ["chief_complaint", "duration", "treatment_taken", "hopi", "birth_history", "immunisation", "feeding_history", "development", "past_history", "weight", "height", "head_circumference", "nutritional_status", "general_condition", "hydration", "pallor", "ent", "rs", "cvs", "pa", "cns", "provisional_diagnosis", "drug_dosing", "plan"],
    "general-medicine": ["chief_complaint", "duration", "onset", "progression", "hopi", "past_history", "personal_history", "allergies_reviewed", "allergy_notes", "general_condition", "pallor", "icterus", "cyanosis", "oedema", "cvs", "rs", "pa", "cns", "provisional_diagnosis", "plan"],
  };
  // Fields version 2 deliberately moved to another section. Only new notes
  // see the move: a note from before 0019 reads in version 1 (noteTemplateOf),
  // and one signed since keeps the definition it was signed in.
  const MOVED: Record<string, Record<string, string>> = {
    "obstetrics-gynaecology": {
      pedal_oedema: "Antenatal Visit",
      fundal_height: "Antenatal Visit",
      presentation: "Antenatal Visit",
      fhr: "Antenatal Visit",
    },
  };
  type Placed = { section: string; label: string; type: string; options?: string[] };
  const placed = (t: ClinicalTemplate, kind: "sections" | "roundSections") =>
    new Map<string, Placed>(
      (t[kind] ?? []).flatMap((sec) =>
        sec.fields.map((f) => [f.key, { section: sec.title, label: f.label, type: f.type, options: f.options }] as const)
      )
    );
  for (const [key, keys] of Object.entries(V1)) {
    const t = getTemplate(key);
    const v1 = firstVersionTemplate(key)!;
    expect(t.version, key).toBe(2);
    // The keys listed above are exactly version 1's consultation keys.
    expect(v1.sections.flatMap((sec) => sec.fields.map((f) => f.key)).sort(), `${key}: version 1's keys`).toEqual([...keys].sort());
    for (const kind of ["sections", "roundSections"] as const) {
      const before = placed(v1, kind);
      const after = placed(t, kind);
      for (const [k, was] of before) {
        const now = after.get(k);
        expect(now, `${key} ${kind}: ${k} removed or renamed`).toBeTruthy();
        if (!now) continue;
        const movedTo = kind === "sections" ? MOVED[key]?.[k] : undefined;
        expect(now.section, `${key} ${kind}: ${k}'s section`).toBe(movedTo ?? was.section);
        expect(now.label, `${key} ${kind}: ${k}'s label`).toBe(was.label);
        expect(now.type, `${key} ${kind}: ${k}'s type`).toBe(was.type);
        expect(now.options, `${key} ${kind}: ${k}'s options`).toEqual(was.options);
      }
      // Every intended move is real: the field was elsewhere in version 1.
      if (kind === "sections") {
        for (const [k, to] of Object.entries(MOVED[key] ?? {})) {
          expect(before.get(k)?.section, `${key}: ${k} moved`).not.toBe(to);
          expect(after.get(k)?.section, `${key}: ${k} moved`).toBe(to);
        }
      }
    }
    expect(t.$comment, `${key}: the draft-review header`).toMatch(/^Draft clinical template: must be reviewed and approved by a qualified .+ before production use\.$/);
  }
  const eye = getTemplate("ophthalmology");
  expect(eye.$comment).toBe("Draft clinical template: must be reviewed and approved by a qualified ophthalmologist before production use.");
  // Right eye and left eye side by side: every od_ field has its os_ twin, each half a row.
  const fields = eye.sections.flatMap((s) => s.fields);
  for (const f of fields.filter((x) => x.key.startsWith("od_"))) {
    const twin = fields.find((x) => x.key === `os_${f.key.slice(3)}`);
    expect(twin, `${f.key} has its left-eye twin`).toBeTruthy();
    expect([f.span, twin?.span], f.key).toEqual([6, 6]);
  }
});
