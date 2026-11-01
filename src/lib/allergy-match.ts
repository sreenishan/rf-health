import { isNoKnownAllergy } from "@/lib/allergy";
import { allergyDetail, allergySummary, substanceKey, type AllergyRowLike } from "@/lib/allergy-list";

/**
 * The prescribing allergy check (consents plan B3 and B4; owner decisions
 * OD-5, OD-5b and OD-5c, 31 Oct 2026). Pure: the prescription pad runs it in
 * the browser while the doctor chooses a drug, and the server runs the very
 * same function inside the prescribing (and pharmacy mapping) transaction, so
 * what the warning showed is what the save checks.
 *
 * A drug line matches an allergy when:
 *  1. the line's stock item is the allergy's own stock item (drug_id), or
 *  2. every word naming the allergy's substance appears in the drug's name
 *     as a whole word ("Penicillin" matches "Penicillin G", never
 *     "Ampicillin"; "pen" matches nothing; "Ciprofloxacin tablets" matches
 *     "Ciprofloxacin 500mg": form, dose and route words and strengths are
 *     not part of the substance), or
 *  3. the allergy and the drug fall in the same class of the small class list
 *     below (a penicillin allergy matches amoxicillin).
 *
 * Every allergy on the banner is checked, verified or not (an unverified
 * allergy still warns, labelled unverified); refuted, inactive and entered in
 * error ones are not. The registration text is checked too, while it shows
 * on the banner, word by word.
 *
 * A match never blocks prescribing: the prescriber (or the pharmacist mapping
 * a free-text line) gives a reason, and the reason is bound to the exact set
 * of matches the warning showed (`allergyAck`). A different drug, or an
 * allergy recorded after the warning was shown, needs the warning again.
 */

/* ── The drug-class list (OD-5b) ─────────────────────────────────────────── */

/**
 * CLINICIAN REVIEW PENDING. A small, hand-kept list of drug classes for the
 * allergy warning, approved by the owner as a starting point (OD-5b, 31 Oct
 * 2026). Its clinical content has not been reviewed by a clinician yet: the
 * classes and members must be checked before go-live, and the list extended
 * only by that review. An allergy written as any term or member of a class
 * matches a drug whose name holds any member of that class.
 */
export const DRUG_CLASS_REVIEW = "clinician review pending";

export type DrugClass = {
  name: string;
  /** How the class itself is written in an allergy ("sulfa", "NSAIDs"). */
  terms: readonly string[];
  /** Generic names whose drug falls in the class. */
  members: readonly string[];
};

export const DRUG_CLASSES: readonly DrugClass[] = [
  {
    name: "Penicillins",
    terms: ["penicillin", "penicillins"],
    members: [
      "penicillin",
      "benzylpenicillin",
      "phenoxymethylpenicillin",
      "benzathine penicillin",
      "procaine penicillin",
      "amoxicillin",
      "amoxycillin",
      "ampicillin",
      "cloxacillin",
      "dicloxacillin",
      "flucloxacillin",
      "piperacillin",
      "co amoxiclav",
      "amoxiclav",
    ],
  },
  {
    name: "Sulfonamides",
    terms: ["sulfa", "sulpha", "sulfonamide", "sulfonamides", "sulphonamide", "sulphonamides"],
    members: [
      "sulfamethoxazole",
      "sulphamethoxazole",
      "cotrimoxazole",
      "co trimoxazole",
      "sulfasalazine",
      "sulphasalazine",
      "sulfadiazine",
      "sulphadiazine",
    ],
  },
  {
    name: "NSAIDs",
    terms: ["nsaid", "nsaids", "non steroidal anti inflammatory", "nonsteroidal anti inflammatory"],
    members: [
      "aspirin",
      "acetylsalicylic acid",
      "ibuprofen",
      "diclofenac",
      "aceclofenac",
      "naproxen",
      "ketorolac",
      "indomethacin",
      "mefenamic acid",
      "piroxicam",
      "ketoprofen",
      "nimesulide",
      "etoricoxib",
      "celecoxib",
    ],
  },
];

/* ── Words ───────────────────────────────────────────────────────────────── */

/** Lower-cased words: letters and digits, everything else a break ("Co-Amoxiclav 625mg" -> co, amoxiclav, 625mg). */
export function wordsOf(text: string): string[] {
  return substanceKey(text)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Whether `needle` appears in `hay` as whole consecutive words. */
export function hasWords(hay: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > hay.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    if (needle.every((w, j) => hay[i + j] === w)) return true;
  }
  return false;
}

/** Words of the registration text that are not a substance on their own. */
const LEGACY_STOP = new Set([
  "allergy", "allergies", "allergic", "to", "and", "or", "the", "of", "with", "on", "in", "drug", "drugs",
  "medicine", "medicines", "tablet", "tablets", "tab", "injection", "inj", "cap", "capsule", "syrup", "syp",
  "rash", "itching", "itch", "swelling", "reaction", "reactions", "history", "h", "o", "known", "group",
  "mild", "moderate", "severe", "since", "years", "year", "childhood", "patient", "says", "said",
]);

/** Dose units and routes: written beside a substance ("500 mg", "(oral)"), never a substance themselves. */
const ROW_STOP = new Set(["oral", "iv", "im", "sc", "po", "mg", "ml", "mcg", "gm", "dose", "doses", "strength"]);

/**
 * The words of an allergy row that name the substance: the form, dose and
 * route words and any number or strength ("500mg") dropped, so "Ciprofloxacin
 * tablets" and "Metformin 500mg" are matched on the substance alone. The
 * row's own words if nothing else is left.
 */
export function substanceWords(words: readonly string[]): string[] {
  const s = words.filter((w) => !LEGACY_STOP.has(w) && !ROW_STOP.has(w) && !/^\d/.test(w));
  return s.length > 0 ? s : [...words];
}

/* ── Matching ────────────────────────────────────────────────────────────── */

/** A drug line as the check reads it: its stock item (if any) and its name as written or labelled. */
export type RxLineForMatch = { drugId: number | null; drugName: string };

/** A row with its stock item, as the server reads it (`drugId` may be absent on the client). */
export type MatchRow = AllergyRowLike & { drugId?: number | null };

/** What the check reads: the patient's allergy rows and the registration text. */
export type AllergySource = { rows: readonly MatchRow[]; legacyText: string | null };

export type MatchBasis =
  | { kind: "drug" }
  | { kind: "name"; term: string }
  | { kind: "class"; className: string };

export type AllergyMatch = {
  /** "A12" for allergy row 12; "L" and a hash of the text for the registration text. */
  key: string;
  substance: string;
  /** "rash, severe", or "" */
  detail: string;
  /** "Patient-reported – not verified", "Verified by Dr X", "Recorded at registration – not verified". */
  label: string;
  verification: "verified" | "unverified";
  legacy: boolean;
  basis: MatchBasis;
};

/** FNV-1a, 32 bit, base 36: the same in the browser and on the server. Not a security hash. */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function classesOf(words: readonly string[], withTerms: boolean): DrugClass[] {
  return DRUG_CLASSES.filter(
    (c) =>
      c.members.some((m) => hasWords(words, wordsOf(m))) ||
      (withTerms && c.terms.some((t) => hasWords(words, wordsOf(t))))
  );
}

/** Why one allergy (its words, its stock item) matches the drug, or null. */
function basisFor(
  drugWords: readonly string[],
  drugClasses: readonly DrugClass[],
  line: RxLineForMatch,
  allergy: { words: readonly string[]; drugId?: number | null; legacy: boolean }
): MatchBasis | null {
  if (allergy.drugId != null && line.drugId != null && allergy.drugId === line.drugId) return { kind: "drug" };
  if (allergy.legacy) {
    // The registration text is free prose: each substance-like word on its own.
    const word = allergy.words.find((w) => w.length >= 3 && !LEGACY_STOP.has(w) && !/^\d/.test(w) && drugWords.includes(w));
    if (word) return { kind: "name", term: word };
  } else {
    // Every word that names the substance, as a whole word of the drug name (order and strength aside).
    const named = substanceWords(allergy.words);
    if (named.every((w) => drugWords.includes(w))) return { kind: "name", term: named.join(" ") };
  }
  const shared = classesOf(allergy.words, true).find((c) => drugClasses.includes(c));
  return shared ? { kind: "class", className: shared.name } : null;
}

/**
 * The allergies a drug line matches: every row on the banner (verified or
 * not), then the registration text while it shows. Empty when none.
 */
export function matchAllergies(line: RxLineForMatch, source: AllergySource): AllergyMatch[] {
  const drugWords = wordsOf(line.drugName);
  if (drugWords.length === 0 && line.drugId == null) return [];
  const drugClasses = classesOf(drugWords, false);
  const summary = allergySummary(source.rows, source.legacyText);
  const byId = new Map(source.rows.map((r) => [r.id, r]));
  const out: AllergyMatch[] = [];
  for (const item of summary.items) {
    const row = byId.get(item.id);
    if (!row) continue;
    const basis = basisFor(drugWords, drugClasses, line, { words: wordsOf(row.substance), drugId: row.drugId, legacy: false });
    if (!basis) continue;
    out.push({
      key: `A${row.id}`,
      substance: row.substance,
      detail: allergyDetail(row),
      label: item.label,
      verification: row.verification === "verified" ? "verified" : "unverified",
      legacy: false,
      basis,
    });
  }
  if (summary.legacy && !isNoKnownAllergy(summary.legacy.text)) {
    const basis = basisFor(drugWords, drugClasses, line, { words: wordsOf(summary.legacy.text), legacy: true });
    if (basis) {
      out.push({
        key: `L${shortHash(summary.legacy.text)}`,
        substance: summary.legacy.text,
        detail: "",
        label: summary.legacy.label,
        verification: "unverified",
        legacy: true,
        basis,
      });
    }
  }
  return out;
}

/**
 * What an override reason is bound to: the drug and the exact matches the
 * warning showed. "" when nothing matched. A reason posted with any other
 * value covers nothing: the warning is shown again.
 */
export function allergyAck(line: RxLineForMatch, matches: readonly AllergyMatch[]): string {
  if (matches.length === 0) return "";
  const drug = line.drugId != null ? `d${line.drugId}` : `n${shortHash(wordsOf(line.drugName).join(" "))}`;
  return `${drug}|${matches.map((m) => m.key).sort().join(",")}`;
}

/** Why it matched, in words: "same stock item", "name contains penicillin", "Penicillins class (clinician review pending)". */
export function basisText(basis: MatchBasis): string {
  if (basis.kind === "drug") return "same stock item as the allergy";
  if (basis.kind === "name") return `the drug name contains "${basis.term}"`;
  return `same drug class: ${basis.className} (class list, ${DRUG_CLASS_REVIEW})`;
}

/** One match as one line: "Penicillin (rash, severe) – Patient-reported – not verified". */
export function matchLine(m: AllergyMatch): string {
  return `${m.substance}${m.detail ? ` (${m.detail})` : ""} – ${m.label}`;
}

/** The matches as a sentence part: "Penicillin (Patient-reported – not verified); Sulpha drugs (...)". */
export function matchList(matches: readonly AllergyMatch[]): string {
  return matches.map((m) => `${m.substance} (${m.label})`).join("; ");
}

export const OVERRIDE_REASON_MAX = 500;

/** The words of the warning and its refusals, shared by the screens, the actions and the specs. */
export const ALLERGY_WARNING = {
  title: "Allergy warning",
  reasonLabel: "Reason to prescribe despite the allergy",
  pharmacistReasonLabel: "Pharmacist's reason to use this item despite the allergy",
  reasonHint: "Required. Saved with the prescription line and in the audit trail.",
  refused: (drug: string, matches: readonly AllergyMatch[]) =>
    `Not added. ${drug} matches this patient's allergy list: ${matchList(matches)}. To prescribe it anyway, give your reason in the allergy warning and add it again.`,
  changed: (drug: string, matches: readonly AllergyMatch[]) =>
    `Not added. The allergy list or the drug changed after the warning was shown. ${drug} now matches: ${matchList(matches)}. Check the warning and give your reason again.`,
  reasonTooLong: `Not added. Keep the reason to ${OVERRIDE_REASON_MAX} characters.`,
  mapRefused: (item: string, matches: readonly AllergyMatch[]) =>
    `Not mapped. ${item} matches this patient's allergy list: ${matchList(matches)}. To use it anyway, give the pharmacist's reason below.`,
  mapChanged: (item: string, matches: readonly AllergyMatch[]) =>
    `Not mapped. The allergy list changed after the warning was shown. ${item} now matches: ${matchList(matches)}. Check the warning and give the reason again.`,
} as const;
