import { DRUG_FORMS } from "./constants";

type DrugForm = (typeof DRUG_FORMS)[number];

/**
 * Drug identity: is a prescription line exactly this drug-master item?
 *
 * Pure: no database and no server-only imports, so the prescription pad (a
 * client component), the pharmacy counter, the server actions and the pure
 * specs all use the same rules.
 *
 * A prescription chosen from the drug master carries the item's id
 * (`prescription.drug_id`), and that id is the only thing pharmacy dispenses
 * against. Nothing here ever picks a stock item for a line. It answers two
 * narrower questions:
 *
 *   1. Is a name written as free text the very same product as one master
 *      item? (Then the pad refuses the free text and asks for the item, so a
 *      stocked drug is always prescribed by id.) The counter also shows that
 *      item, never pre-selected, beside an older line the pharmacist has to
 *      map by hand.
 *   2. Are two prescription lines the same drug? (The pad asks before a second
 *      line of a drug already prescribed.)
 *
 * "The very same product" is exact identity after normalising spelling only:
 * the dosage form, every ingredient word, every strength with its unit, and
 * every modifier (SR, ER, Eye, Regular...) must agree, and nothing may be left
 * over on either side. On a combination with more than one strength, each
 * strength must also sit with the same ingredient: words and strengths are then
 * compared in the order written (`identityKey`).
 *
 * Spelling normalised: case, punctuation, "650 mg" and
 * "650mg", "1 g" and "1000 mg", "mcg" and "ug", "IU" and "units", "+" and
 * "and", and pack words ("(strip of 10)", "vial"). A word or strength on one
 * side only means a different product: "Iron + Folic Acid" is not "Folic Acid
 * 5mg", "Normal Saline 3%" is not "Normal Saline 0.9%", "Metformin SR" is not
 * "Metformin". No partial, scored or subset match exists anywhere.
 */

export type DrugLike = { id: number; name: string; form: string; strength: string | null };

/* ── Forms ───────────────────────────────────────────────────────────────── */

/**
 * A drug-master form: exactly one of DRUG_FORMS, the fixed list the formulary
 * screen offers (DG-06). saveDrug refuses anything else, so an item never
 * carries a form the pad, the counter and the quantity ceilings do not know.
 */
export function isDrugForm(form: string): form is DrugForm {
  return (DRUG_FORMS as readonly string[]).includes(form);
}

/* ── Units ───────────────────────────────────────────────────────────────── */

/** What one dispensing unit of a drug-master form is called at the counter. */
const UNIT_NOUN: Record<string, string> = {
  Tablet: "tablets",
  Capsule: "capsules",
  Syrup: "bottles",
  Injection: "vials",
  "IV Fluid": "bottles",
  Ointment: "tubes",
  Drops: "bottles",
  Sachet: "sachets",
};

/** "tablets" (or "tablet" for one); "units" for a form the master does not know. */
export function unitNoun(form: string | null | undefined, qty = 2): string {
  const plural = (form && UNIT_NOUN[form]) || "units";
  return qty === 1 ? plural.replace(/s$/, "") : plural;
}

/** A strength that is only a dash ("–") says there is none. */
function realStrength(strength: string | null | undefined): string | null {
  const s = strength?.trim();
  return s && /[a-z0-9]/i.test(s) ? s : null;
}

/**
 * "Tab. Amlodipine 5mg": the label the pad, the counter, a bill line and a
 * ledger row all use. A name that already states the strength (in any spelling
 * of it) is not given it twice.
 */
export function drugLabel(d: { name: string; strength: string | null }): string {
  const strength = realStrength(d.strength);
  if (!strength) return d.name;
  if (d.name.toLowerCase().includes(strength.toLowerCase())) return d.name;
  const own = strengthsIn(strength);
  const inName = strengthsIn(d.name);
  const stated = own.length > 0 && own.length === inName.length && own.every((s, i) => s === inName[i]);
  return stated ? d.name : `${d.name} ${strength}`;
}

/* ── Strengths ───────────────────────────────────────────────────────────── */

const NUM = String.raw`(\d+(?:\.\d+)?|\.\d+)`;
// Longest spellings first, so "mgs" is not read as "mg" + "s".
const UNIT = String.raw`(micrograms?|milligrams?|mcg|ug|mgs|mg|grams?|gms?|g|mls?|iu|units?|%|meq|mmol)`;
const PER = String.raw`(micrograms?|milligrams?|mcg|ug|mgs|mg|grams?|gms?|g|mls?|l|iu|units?|doses?|tabs?|tablets?)`;
const END = String.raw`(?![a-z0-9])`;
const STRENGTH = new RegExp(`${NUM}\\s*${UNIT}${END}(?:\\s*/\\s*${NUM}?\\s*${PER}${END})?`, "g");

const UNIT_CANON: Record<string, string> = {
  microgram: "mcg",
  micrograms: "mcg",
  mcg: "mcg",
  ug: "mcg",
  milligram: "mg",
  milligrams: "mg",
  mgs: "mg",
  mg: "mg",
  gram: "g",
  grams: "g",
  gm: "g",
  gms: "g",
  g: "g",
  ml: "ml",
  mls: "ml",
  l: "l",
  iu: "iu",
  unit: "iu",
  units: "iu",
  "%": "%",
  meq: "meq",
  mmol: "mmol",
  dose: "dose",
  doses: "dose",
  tab: "tab",
  tabs: "tab",
  tablet: "tab",
  tablets: "tab",
};

/** "0.50" → "0.5", ".5" → "0.5"; no float artefacts from the g → mg step. */
function canonNumber(n: number): string {
  return String(Math.round(n * 1e6) / 1e6);
}

function canonStrength(num: string, unit: string, perNum: string | undefined, perUnit: string | undefined): string {
  let value = Number(num);
  let u = UNIT_CANON[unit] ?? unit;
  // Grams are written as milligrams, so "1 g" and "1000 mg" are one strength.
  if (u === "g") {
    value *= 1000;
    u = "mg";
  }
  let out = `${canonNumber(value)}${u}`;
  if (perUnit) {
    const pn = perNum ? canonNumber(Number(perNum)) : "";
    out += `/${pn === "1" ? "" : pn}${UNIT_CANON[perUnit] ?? perUnit}`;
  }
  return out;
}

/** Lower-case and the few symbol spellings, before anything is read. */
function prepare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[µμ]g/g, "mcg")
    .replace(/i\.u\./g, "iu")
    .replace(/\b[wv]\/[wv]\b/g, " ");
}

/**
 * Every strength in the text, number and unit joined and the unit spelled one
 * way: "250 mg / 5 ml" → "250mg/5ml", "1 g" → "1000mg", "40 IU/ml" → "40iu/ml".
 */
export function strengthsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of prepare(text).matchAll(STRENGTH)) out.push(canonStrength(m[1], m[2], m[3], m[4]));
  return out;
}

/* ── Forms and words ─────────────────────────────────────────────────────── */

/** Dosage-form words, each to its form family. A family is part of identity. */
const FORM_WORD: Record<string, string> = {
  tab: "tablet",
  tabs: "tablet",
  tablet: "tablet",
  tablets: "tablet",
  cap: "capsule",
  caps: "capsule",
  capsule: "capsule",
  capsules: "capsule",
  inj: "injection",
  injection: "injection",
  injections: "injection",
  amp: "injection",
  amps: "injection",
  ampoule: "injection",
  ampoules: "injection",
  ampule: "injection",
  vial: "injection",
  vials: "injection",
  syp: "syrup",
  syr: "syrup",
  syrup: "syrup",
  susp: "suspension",
  suspension: "suspension",
  oint: "ointment",
  ointment: "ointment",
  cream: "cream",
  gel: "gel",
  lotion: "lotion",
  drop: "drops",
  drops: "drops",
  gtt: "drops",
  sachet: "sachet",
  sachets: "sachet",
  iv: "iv fluid",
  fluid: "iv fluid",
  fluids: "iv fluid",
  respule: "respule",
  respules: "respule",
  nebule: "respule",
  nebules: "respule",
  inhaler: "inhaler",
  mdi: "inhaler",
};

/** Packaging and joining words: never part of what the drug is. */
const NOISE = new Set(["and", "with", "of", "strip", "strips", "pack", "packs", "box", "bottle", "bottles", "tube", "tubes"]);

/** "(strip of 10)", "pack of 15", "10's": how it is packed, not what it is. */
const PACK = /\b(?:strip|strips|pack|packs|box|bottle|tube)\s+of\s+\d+\b|\b\d+\s*'?s\b/g;

type Parsed = { forms: Set<string>; words: string[]; strengths: string[] };

/**
 * The text read into its dosage forms, its words (each once, in the order
 * written) and its strengths (every one, in the order written, repeats kept).
 * Order is kept because on a combination it is the only thing saying which
 * strength belongs to which ingredient (see `identityKey`).
 */
function parse(text: string): Parsed {
  const strengths: string[] = [];
  const rest = prepare(text)
    .replace(PACK, " ")
    .replace(STRENGTH, (_all, n: string, u: string, pn: string | undefined, pu: string | undefined) => {
      strengths.push(canonStrength(n, u, pn, pu));
      return " ";
    });
  const forms = new Set<string>();
  const words: string[] = [];
  for (const w of rest.split(/[^a-z0-9]+/)) {
    if (!w) continue;
    const family = FORM_WORD[w];
    if (family) forms.add(family);
    else if (!NOISE.has(w)) words.push(w);
  }
  return { forms, words: [...new Set(words)], strengths };
}

/** A drug as identity sees it. `words` and `strengths` are in the order written. */
export type DrugIdentity = { form: string; words: string[]; strengths: string[] };

/**
 * What a name written on a prescription says the drug is, or null when it does
 * not say enough to be sure: no dosage form, two different forms, or no name.
 */
export function prescribedIdentity(text: string): DrugIdentity | null {
  const p = parse(text);
  if (p.forms.size !== 1 || p.words.length === 0) return null;
  return { form: [...p.forms][0], words: p.words, strengths: p.strengths };
}

/** The family of a drug-master form ("IV Fluid" → "iv fluid"), or null for an unknown form. */
function masterFormFamily(form: string): string | null {
  const families = new Set<string | undefined>(
    form
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map((w) => FORM_WORD[w] as string | undefined)
  );
  if (families.size !== 1) return null;
  const [family] = [...families];
  return family ?? null;
}

/**
 * What a drug-master item is: its form, the words of its name and its
 * strength. Null when the item contradicts itself (a name that says one form
 * filed under another), so it is never anyone's exact match.
 */
export function masterIdentity(d: Pick<DrugLike, "name" | "form" | "strength">): DrugIdentity | null {
  const family = masterFormFamily(d.form);
  if (!family) return null;
  // The name and the strength column read separately, so a strength written in
  // both ("Tab. Paracetamol 650mg", strength "650mg") is counted once; the
  // strength column's strengths follow the name's, as `drugLabel` prints them.
  const name = parse(d.name);
  const strength = parse(realStrength(d.strength) ?? "");
  const words = [...new Set([...name.words, ...strength.words])];
  if (words.length === 0) return null;
  for (const f of [...name.forms, ...strength.forms]) if (f !== family) return null;
  const same =
    name.strengths.length === strength.strengths.length && name.strengths.every((s, i) => s === strength.strengths[i]);
  const strengths = same ? name.strengths : [...name.strengths, ...strength.strengths];
  return { form: family, words, strengths };
}

/**
 * One string per identity: equal keys are the same product.
 *
 * With one strength or none, the words are compared as a set: "Amoxicillin +
 * Clavulanate 625 mg" is "Clavulanate + Amoxicillin 625 mg". With two or more
 * strengths, which strength belongs to which ingredient is said only by the
 * order they are written in, so the words and the strengths are both compared
 * in that order. "Amlodipine 10 mg + Atorvastatin 5 mg" is then never
 * "Amlodipine + Atorvastatin 5mg + 10mg"; the same product with its
 * ingredients written the other way round is no match either, which is safe:
 * nothing is assumed.
 */
export function identityKey(id: DrugIdentity): string {
  const words = id.strengths.length > 1 ? id.words : [...id.words].sort();
  return `${id.form}|${words.join(" ")}|${id.strengths.join(" ")}`;
}

/**
 * The one drug-master item that is exactly the drug this text names, or null:
 * when none is, when the text does not say enough, or when two items would be
 * (an ambiguous master is never resolved by guessing).
 */
export function exactStockMatch<D extends DrugLike>(text: string, drugs: readonly D[]): D | null {
  const rx = prescribedIdentity(text);
  if (!rx) return null;
  const key = identityKey(rx);
  const hits = drugs.filter((d) => {
    const m = masterIdentity(d);
    return m !== null && identityKey(m) === key;
  });
  return hits.length === 1 ? hits[0] : null;
}

/* ── Same drug on two lines ──────────────────────────────────────────────── */

/** Free text compared as written, with only case, spacing and strength spelling evened out. */
function plainText(text: string): string {
  const strengths: string[] = [];
  const marked = prepare(text).replace(STRENGTH, (_a, n: string, u: string, pn: string | undefined, pu: string | undefined) => {
    strengths.push(canonStrength(n, u, pn, pu));
    return ` §${strengths.length - 1} `;
  });
  return marked
    .split(/[^a-z0-9§]+/)
    .filter(Boolean)
    .map((w) => (w.startsWith("§") ? strengths[Number(w.slice(1))] : w))
    .join(" ");
}

/** A prescription line as the duplicate check sees it: its drug-master item (if any) and its name. */
export type RxLineRef = { drugId: number | null; drugName: string };

/**
 * One key per drug: two lines with the same key are the same drug. A line with
 * a drug-master item keys on that item's identity, a line without one on the
 * identity its text names (or the text itself), so a new line chosen from the
 * master and an older free-text line of the same product compare equal.
 */
export function lineDrugKey(line: RxLineRef, drugsById: ReadonlyMap<number, DrugLike>): string {
  if (line.drugId != null) {
    const d = drugsById.get(line.drugId);
    const id = d ? masterIdentity(d) : null;
    return id ? identityKey(id) : `drug:${line.drugId}`;
  }
  const id = prescribedIdentity(line.drugName);
  return id ? identityKey(id) : `text:${plainText(line.drugName)}`;
}

/** The line already prescribed that is the same drug as `line`, if there is one. */
export function samePrescribedDrug<L extends RxLineRef>(
  line: RxLineRef,
  existing: readonly L[],
  drugsById: ReadonlyMap<number, DrugLike>
): L | null {
  const key = lineDrugKey(line, drugsById);
  return existing.find((e) => lineDrugKey(e, drugsById) === key) ?? null;
}
