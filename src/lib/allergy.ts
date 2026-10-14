/**
 * Does a patient's recorded allergy text name an allergy?
 *
 * `patient.allergies` is free text. The red Allergies banner (patient header,
 * quick view, the record's Clinical Flags) and the printed allergy line all ask
 * this one module, so every screen reads the same value the same way.
 *
 * The text means "no known allergy" only when the WHOLE value is one of a fixed
 * set of none-phrases (None, Nil, NKDA, No known allergies, ...), ignoring case,
 * punctuation and spacing. Anything else is an allergy, shown in red: "NKDA but
 * penicillin rash", "No known food allergy; Penicillin - anaphylaxis" and
 * "None known except sulfa" all name one. A value that only starts with a
 * none-phrase is never read as none, and a value this module cannot read (an
 * unfamiliar abbreviation, another script) is shown rather than hidden: an
 * allergy shown in red that turns out to be none costs a glance, one hidden
 * costs a reaction.
 *
 * Pure: no database and no server-only imports, so the client quick view and
 * the pure specs use it too.
 */

/** The whole-value none-phrases, as `normalise` writes them. */
const NONE_PHRASES: ReadonlySet<string> = new Set([
  "none",
  "none known",
  "nil",
  "nil known",
  "nkda",
  "nka",
  "no known allergy",
  "no known allergies",
  "no known drug allergy",
  "no known drug allergies",
  "no allergy",
  "no allergies",
]);

/**
 * Lower case, dots dropped ("N.K.D.A." reads as "nkda"), every run of
 * punctuation, spacing and invisible format characters (a zero-width space
 * pasted from a message) turned into one space, trimmed.
 *
 * Everything else is kept as written: letters, vowel signs and digits of every
 * script, and symbols. So "Nil பென்சிலின்" or "None पेनिसिलिन" keeps its
 * allergen and is not a none-phrase, and neither is "None 💊". Only separators
 * are ever set aside, never something a clerk may have meant as content.
 */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[\s\p{P}\p{Z}\p{Cc}\p{Cf}]+/gu, " ")
    .trim();
}

/** True only when the whole value is a none-phrase: "Nil known", "NKDA.", "No known allergies". */
export function isNoKnownAllergy(text: string | null | undefined): boolean {
  const t = normalise(text ?? "");
  return t !== "" && NONE_PHRASES.has(t);
}

/**
 * True when the value names an allergy: anything non-blank that is not a
 * none-phrase. Blank (nothing recorded) is not an allergy; the record says
 * "None recorded" for it.
 */
export function hasRecordedAllergy(text: string | null | undefined): boolean {
  const t = (text ?? "").trim();
  return t !== "" && !isNoKnownAllergy(t);
}
