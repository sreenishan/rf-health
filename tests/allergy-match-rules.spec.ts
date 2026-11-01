import { expect, test } from "@playwright/test";
import {
  ALLERGY_WARNING,
  DRUG_CLASSES,
  DRUG_CLASS_REVIEW,
  allergyAck,
  basisText,
  substanceWords,
  hasWords,
  matchAllergies,
  matchLine,
  wordsOf,
  type AllergySource,
  type MatchRow,
} from "../src/lib/allergy-match";
import { LEGACY_LABEL } from "../src/lib/allergy-list";

/**
 * The prescribing allergy check (consents plan B3 and B4; owner decisions
 * OD-5, OD-5b and OD-5c, 31 Oct 2026), checked without a browser: the match by
 * stock item, by whole words of the name and by the small class list; no
 * false positive on a part of a word; unverified allergies match and refuted,
 * inactive and entered-in-error ones do not; the registration text matches
 * while it shows; and the override is bound to the exact matches shown.
 * Synthetic rows only; nothing is read from or written to the database.
 */

function row(over: Partial<MatchRow> & { id: number; substance: string }): MatchRow {
  return {
    allergyType: "drug",
    reaction: null,
    severity: "unknown",
    status: "active",
    source: "patient",
    verification: "unverified",
    verifiedByName: null,
    legacyTextSnapshot: null,
    drugId: null,
    ...over,
  };
}

const src = (rows: MatchRow[], legacyText: string | null = null): AllergySource => ({ rows, legacyText });
const AMOX = { drugId: 7, drugName: "Tab. Amoxicillin + Clavulanate 625mg" };
const PARA = { drugId: 3, drugName: "Tab. Paracetamol 650mg" };
const DICLO = { drugId: 9, drugName: "Tab. Diclofenac 50mg" };

test("words: lower case, NFKC, punctuation a break; whole consecutive words only", () => {
  expect(wordsOf("  Co-Amoxiclav  625MG ")).toEqual(["co", "amoxiclav", "625mg"]);
  expect(hasWords(["tab", "penicillin", "v"], ["penicillin", "v"])).toBe(true);
  expect(hasWords(["tab", "ampicillin"], ["pen"])).toBe(false);
  expect(hasWords(["tab", "ampicillin"], ["penicillin"])).toBe(false);
  expect(hasWords(["a"], [])).toBe(false);
});

test("by stock item: the allergy's own drug_id matches whatever the name says", () => {
  const m = matchAllergies({ drugId: 42, drugName: "Brand X" }, src([row({ id: 1, substance: "Brand Y", drugId: 42 })]));
  expect(m.map((x) => [x.key, x.basis.kind])).toEqual([["A1", "drug"]]);
  expect(basisText(m[0].basis)).toBe("same stock item as the allergy");
});

test("by name: the substance as whole words of the drug name; never a part of a word", () => {
  const amox = matchAllergies(AMOX, src([row({ id: 2, substance: "Amoxicillin + Clavulanate" })]));
  expect(amox.map((x) => x.basis)).toEqual([{ kind: "name", term: "amoxicillin clavulanate" }]);
  // "pen" is a part of "penicillin" and of nothing as a word: no match.
  expect(matchAllergies({ drugId: null, drugName: "Ampicillin 500 mg" }, src([row({ id: 3, substance: "pen" })]))).toEqual([]);
  expect(matchAllergies({ drugId: null, drugName: "Penicillin V" }, src([row({ id: 3, substance: "pen" })]))).toEqual([]);
  // An unrelated drug: nothing.
  expect(matchAllergies(PARA, src([row({ id: 4, substance: "Penicillin" })]))).toEqual([]);
});

test("by name: form, dose and route words and strengths written with the substance do not stop the warning", () => {
  const CIPRO = { drugId: null, drugName: "Ciprofloxacin 500mg" };
  for (const substance of ["Ciprofloxacin tablets", "Ciprofloxacin (oral)", "Ciprofloxacin 250 mg", "Inj. Ciprofloxacin"]) {
    expect(matchAllergies(CIPRO, src([row({ id: 11, substance })])).map((x) => x.basis), substance).toEqual([{ kind: "name", term: "ciprofloxacin" }]);
  }
  expect(matchAllergies({ drugId: null, drugName: "Tab. Metformin 850mg" }, src([row({ id: 12, substance: "Metformin 500mg" })]))[0].basis).toEqual({
    kind: "name",
    term: "metformin",
  });
  // Another strength of the same drug: matched by name, not only by its class.
  expect(matchAllergies({ drugId: null, drugName: "Amoxicillin 250mg" }, src([row({ id: 13, substance: "Amoxicillin 500mg" })]))[0].basis).toEqual({
    kind: "name",
    term: "amoxicillin",
  });
  expect(substanceWords(wordsOf("Ciprofloxacin tablets 500 mg (oral)"))).toEqual(["ciprofloxacin"]);
  // Still never a part of a word, and a different substance never matches.
  expect(matchAllergies({ drugId: null, drugName: "Levofloxacin 500mg" }, src([row({ id: 14, substance: "Ciprofloxacin tablets" })]))).toEqual([]);
});

test("by class (clinician review pending): penicillins, sulfonamides, NSAIDs", () => {
  expect(DRUG_CLASS_REVIEW).toBe("clinician review pending");
  expect(DRUG_CLASSES.map((c) => c.name)).toEqual(["Penicillins", "Sulfonamides", "NSAIDs"]);
  const pen = matchAllergies(AMOX, src([row({ id: 5, substance: "Penicillin", reaction: "rash", severity: "severe" })]));
  expect(pen).toHaveLength(1);
  expect(pen[0].basis).toEqual({ kind: "class", className: "Penicillins" });
  expect(basisText(pen[0].basis)).toBe("same drug class: Penicillins (class list, clinician review pending)");
  expect(matchLine(pen[0])).toBe("Penicillin (rash, severe) – Patient-reported – not verified");
  // A member written as the allergy matches another member.
  expect(matchAllergies({ drugId: null, drugName: "Ampicillin 500 mg" }, src([row({ id: 6, substance: "Amoxicillin" })]))[0].basis.kind).toBe("class");
  expect(matchAllergies({ drugId: null, drugName: "Cotrimoxazole DS" }, src([row({ id: 7, substance: "Sulfa drugs" })]))[0].basis).toEqual({ kind: "class", className: "Sulfonamides" });
  expect(matchAllergies(DICLO, src([row({ id: 8, substance: "NSAIDs" })]))[0].basis).toEqual({ kind: "class", className: "NSAIDs" });
  expect(matchAllergies(DICLO, src([row({ id: 9, substance: "Ibuprofen" })]))[0].basis.kind).toBe("class");
  // Paracetamol is in no class here.
  expect(matchAllergies(PARA, src([row({ id: 10, substance: "NSAIDs" }), row({ id: 11, substance: "Penicillin" })]))).toEqual([]);
});

test("which rows: unverified and verified warn; refuted, inactive and entered in error do not", () => {
  const rows = [
    row({ id: 1, substance: "Penicillin" }),
    row({ id: 2, substance: "Amoxicillin", verification: "verified", verifiedByName: "Dr. A" }),
    row({ id: 3, substance: "Ampicillin", verification: "refuted", verifiedByName: "Dr. A" }),
    row({ id: 4, substance: "Cloxacillin", status: "inactive" }),
    row({ id: 5, substance: "Piperacillin", status: "entered_in_error" }),
  ];
  const m = matchAllergies(AMOX, src(rows));
  expect(m.map((x) => x.key).sort()).toEqual(["A1", "A2"]);
  expect(m.find((x) => x.key === "A1")?.verification).toBe("unverified");
  expect(m.find((x) => x.key === "A1")?.label).toBe("Patient-reported – not verified");
  expect(m.find((x) => x.key === "A2")?.label).toBe("Verified by Dr. A");
});

test("the registration text: matched word by word while it shows, labelled not verified; none-phrases never", () => {
  const sulpha = matchAllergies({ drugId: null, drugName: "Cotrimoxazole 960 mg" }, src([], "Allergic to sulpha drugs"));
  expect(sulpha).toHaveLength(1);
  expect(sulpha[0].legacy).toBe(true);
  expect(sulpha[0].label).toBe(LEGACY_LABEL);
  expect(sulpha[0].key).toMatch(/^L[0-9a-z]+$/);
  expect(matchAllergies(PARA, src([], "Paracetamol - rash"))[0].basis).toEqual({ kind: "name", term: "paracetamol" });
  // Words that are not a substance ("drug", "tablet", "rash") never match on their own.
  expect(matchAllergies({ drugId: null, drugName: "Rash cream tablet" }, src([], "drug rash tablet"))).toEqual([]);
  expect(matchAllergies(PARA, src([], "Nil known"))).toEqual([]);
  expect(matchAllergies(PARA, src([], ""))).toEqual([]);
  // Converted into a row on the banner: the row warns, the text does not twice.
  const converted = row({ id: 12, substance: "Paracetamol", source: "legacy_registration", legacyTextSnapshot: "Paracetamol" });
  expect(matchAllergies(PARA, src([converted], "Paracetamol")).map((x) => x.key)).toEqual(["A12"]);
});

test("the override is bound to the drug and the exact matches shown", () => {
  const one = matchAllergies(AMOX, src([row({ id: 1, substance: "Penicillin" })]));
  const two = matchAllergies(AMOX, src([row({ id: 1, substance: "Penicillin" }), row({ id: 2, substance: "Amoxicillin" })]));
  const ackOne = allergyAck(AMOX, one);
  expect(ackOne).toBe("d7|A1");
  expect(allergyAck(AMOX, two)).toBe("d7|A1,A2");
  expect(allergyAck(AMOX, two)).not.toBe(ackOne);
  // Another drug with the same match is another acknowledgement.
  const ampi = { drugId: null, drugName: "Ampicillin 500 mg" };
  expect(allergyAck(ampi, matchAllergies(ampi, src([row({ id: 1, substance: "Penicillin" })])))).not.toBe(ackOne);
  // Free text: spacing and case do not change it.
  const a = { drugId: null, drugName: "Ampicillin  500 MG" };
  expect(allergyAck(a, matchAllergies(a, src([row({ id: 1, substance: "Penicillin" })])))).toBe(
    allergyAck(ampi, matchAllergies(ampi, src([row({ id: 1, substance: "Penicillin" })])))
  );
  // Nothing matched: nothing to acknowledge.
  expect(allergyAck(PARA, [])).toBe("");
  // A changed registration text is another acknowledgement.
  const l1 = matchAllergies(PARA, src([], "Paracetamol"));
  const l2 = matchAllergies(PARA, src([], "Paracetamol, dust"));
  expect(allergyAck(PARA, l1)).not.toBe(allergyAck(PARA, l2));
});

test("the warning's words", () => {
  const m = matchAllergies(AMOX, src([row({ id: 1, substance: "Penicillin" })]));
  expect(ALLERGY_WARNING.refused(AMOX.drugName, m)).toBe(
    "Not added. Tab. Amoxicillin + Clavulanate 625mg matches this patient's allergy list: Penicillin (Patient-reported – not verified). To prescribe it anyway, give your reason in the allergy warning and add it again."
  );
  for (const text of [ALLERGY_WARNING.title, ALLERGY_WARNING.reasonLabel, ALLERGY_WARNING.pharmacistReasonLabel, ALLERGY_WARNING.refused("X", m), ALLERGY_WARNING.changed("X", m), ALLERGY_WARNING.mapRefused("X", m), ALLERGY_WARNING.mapChanged("X", m)]) {
    expect(text, "no em dash in screen text").not.toContain("—");
  }
});
