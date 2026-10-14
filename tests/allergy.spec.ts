import { expect, test } from "@playwright/test";
import { hasRecordedAllergy, isNoKnownAllergy } from "../src/lib/allergy";

/**
 * The shared allergy rule (src/lib/allergy.ts, HMIS-003), checked without a
 * browser: the text means "no known allergy" only when the WHOLE value is a
 * none-phrase. Every screen that shows allergies (patient header, quick view,
 * the record's Clinical Flags, prescription and discharge prints) asks this
 * one helper. Pure functions only; nothing is read from or written to the demo.
 */

/** Values that name an allergy, however they start: the banner must show. */
const ALLERGIES = [
  "Penicillin",
  "Sulpha drugs",
  "Dust, pollen",
  "NKDA but penicillin rash",
  "NKDA, latex",
  "NKDA per old notes, latex allergy confirmed",
  "No known food allergy; Penicillin - anaphylaxis",
  "No known drug allergies except sulfa",
  "None known except sulfa",
  "Nil, but rash with amoxicillin",
  "nil known; ibuprofen causes wheeze",
  "None. Latex.",
  "No known allergies?? check penicillin",
  "Not known",
  "N/A",
  "-",
  "पेनिसिलिन",
  // A none-phrase with the allergen written in an Indian script: the script's
  // letters are content, never separators.
  "Nil பென்சிலின்",
  "None पेनिसिलिन",
  "NKDA – पेनिसिलिन से रिएक्शन",
  "Nil (பென்சிலின் ஒவ்வாமை)",
  "No known allergies, సల్ఫా",
  "None 💊",
];

/** Exact none-phrases, in the spellings a desk actually types. */
const NONE = [
  "None",
  "none",
  "NONE.",
  "None known",
  "Nil",
  "nil",
  "Nil.",
  "Nil known",
  "NIL KNOWN",
  "NKDA",
  "nkda",
  "N.K.D.A.",
  "NKA",
  "No known allergies",
  "No known allergies.",
  "no known allergy",
  "No Known Drug Allergies",
  "No known drug allergy",
  "No-known-allergies",
  "  no   known  allergies  ",
  "No allergies",
  "Nil​", // a zero-width space pasted from a message is not content
];

test("a value that names an allergy is an allergy, whatever it starts with", () => {
  for (const text of ALLERGIES) {
    expect(hasRecordedAllergy(text), text).toBe(true);
    expect(isNoKnownAllergy(text), text).toBe(false);
  }
});

test("only a whole none-phrase reads as no known allergy, ignoring case, punctuation and spacing", () => {
  for (const text of NONE) {
    expect(isNoKnownAllergy(text), text).toBe(true);
    expect(hasRecordedAllergy(text), text).toBe(false);
  }
});

test("blank is neither an allergy nor a none-phrase: nothing is recorded", () => {
  for (const text of [null, undefined, "", "   "]) {
    expect(hasRecordedAllergy(text), String(text)).toBe(false);
    expect(isNoKnownAllergy(text), String(text)).toBe(false);
  }
});

test("the seeded none value reads as none, the seeded allergies as allergies", () => {
  // src/lib/seed/demo-data.ts: NIL = "Nil known"; the others are its allergy values.
  expect(isNoKnownAllergy("Nil known")).toBe(true);
  for (const text of ["Penicillin", "Sulpha drugs", "Dust, pollen", "Ibuprofen", "Peanuts"]) {
    expect(hasRecordedAllergy(text), text).toBe(true);
  }
});
