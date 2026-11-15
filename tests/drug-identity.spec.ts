import { expect, test } from "@playwright/test";
import {
  drugLabel,
  exactStockMatch,
  identityKey,
  masterIdentity,
  samePrescribedDrug,
  strengthsIn,
  unitNoun,
  type DrugLike,
} from "../src/lib/drug-identity";
import {
  DOSE_OPTIONS,
  DURATION_OPTIONS,
  FREQUENCY_OPTIONS,
  MAX_QUANTITY_BY_FORM,
  mappedQuantityError,
  maxQuantity,
  prescriptionLineError,
  quantityLabel,
} from "../src/lib/prescribing";
import { pickBatch, pickerBatches, toStockBatch } from "../src/app/(app)/pharmacy/_lib/batches";
import { RECORDER_NOT_RECORDED, recordedByText, recorderName } from "../src/lib/recorded-by";

/**
 * Drug identity from prescription to dispense (HMIS-002, 007, 023, 033) and the
 * nursing recorder wording (HMIS-014), checked without a browser. Pure
 * functions only; nothing is read from or written to the demo.
 *
 * The fixture is the drug master the demo seeds (src/lib/seed/hmis-modules.ts,
 * DRUGS), with ids in seed order. Prescriptions chosen from the pad carry the
 * item's id and are dispensed against it alone; `exactStockMatch` only says
 * whether a name written as free text is exactly one stocked item (the pad then
 * refuses the free text, and the counter shows that item, unchosen, beside an
 * older line). These specs hold it to "exactly or not at all".
 */

const SEED: Omit<DrugLike, "id">[] = [
  { name: "Tab. Paracetamol", form: "Tablet", strength: "650mg" },
  { name: "Tab. Azithromycin", form: "Tablet", strength: "500mg" },
  { name: "Tab. Amoxicillin + Clavulanate", form: "Tablet", strength: "625mg" },
  { name: "Cap. Omeprazole", form: "Capsule", strength: "20mg" },
  { name: "Tab. Pantoprazole", form: "Tablet", strength: "40mg" },
  { name: "Tab. Cetirizine", form: "Tablet", strength: "10mg" },
  { name: "Tab. Metformin", form: "Tablet", strength: "500mg" },
  { name: "Tab. Telmisartan", form: "Tablet", strength: "40mg" },
  { name: "Tab. Atorvastatin", form: "Tablet", strength: "10mg" },
  { name: "Tab. Diclofenac", form: "Tablet", strength: "50mg" },
  { name: "Tab. Ondansetron", form: "Tablet", strength: "4mg" },
  { name: "Syp. Paracetamol", form: "Syrup", strength: "250mg/5ml" },
  { name: "Tab. Ferrous Ascorbate", form: "Tablet", strength: "100mg" },
  { name: "Tab. Calcium + Vitamin D3", form: "Tablet", strength: "500mg" },
  { name: "Inj. Ceftriaxone", form: "Injection", strength: "1g" },
  { name: "Inj. Tramadol", form: "Injection", strength: "50mg" },
  { name: "IV Fluid, Ringer Lactate", form: "IV Fluid", strength: "500ml" },
  { name: "IV Fluid, Normal Saline", form: "IV Fluid", strength: "500ml" },
  { name: "IV Fluid, Dextrose 5%", form: "IV Fluid", strength: "500ml" },
  { name: "Tab. Amlodipine", form: "Tablet", strength: "5mg" },
  { name: "Tab. Losartan", form: "Tablet", strength: "50mg" },
  { name: "Cap. Doxycycline", form: "Capsule", strength: "100mg" },
  { name: "Tab. Levocetirizine", form: "Tablet", strength: "5mg" },
  { name: "Tab. Montelukast", form: "Tablet", strength: "10mg" },
  { name: "Inhaler, Salbutamol", form: "Drops", strength: "100mcg/dose" },
  { name: "Tab. Prednisolone", form: "Tablet", strength: "10mg" },
  { name: "Tab. Metronidazole", form: "Tablet", strength: "400mg" },
  { name: "Tab. Ranitidine", form: "Tablet", strength: "150mg" },
  { name: "Oint. Mupirocin", form: "Ointment", strength: "2%" },
  { name: "Drops, Ciprofloxacin Eye", form: "Drops", strength: "0.3%" },
  { name: "Tab. Folic Acid", form: "Tablet", strength: "5mg" },
  { name: "Tab. Aspirin", form: "Tablet", strength: "75mg" },
  { name: "Tab. Clopidogrel", form: "Tablet", strength: "75mg" },
  { name: "Sachet, ORS", form: "Sachet", strength: "21.8g" },
  { name: "Tab. Domperidone", form: "Tablet", strength: "10mg" },
  { name: "Tab. Vitamin B Complex", form: "Tablet", strength: "–" },
  { name: "Inj. Hydrocortisone", form: "Injection", strength: "100mg" },
  { name: "Inj. Insulin, Human Regular", form: "Injection", strength: "40 IU/ml" },
  { name: "Tab. Glimepiride", form: "Tablet", strength: "2mg" },
  { name: "Cap. Rabeprazole + Domperidone", form: "Capsule", strength: "20mg" },
  // Appended on 14 Nov 2026 (phase 0), so every line the seed prescribes is stocked.
  { name: "Syp. Paracetamol", form: "Syrup", strength: "125mg/5ml" },
  { name: "Inj. Pantoprazole", form: "Injection", strength: "40mg" },
  { name: "Inj. Ondansetron", form: "Injection", strength: "4mg" },
  { name: "Tab. Ferrous Sulphate + Folic Acid", form: "Tablet", strength: "100mg/0.5mg" },
];
const DRUGS: DrugLike[] = SEED.map((d, i) => ({ id: i + 1, ...d }));
const BY_ID = new Map(DRUGS.map((d) => [d.id, d]));
const byName = (name: string) => {
  const d = DRUGS.find((x) => x.name === name);
  if (!d) throw new Error(`fixture has no ${name}`);
  return d;
};
const label = (d: DrugLike | null) => (d ? drugLabel(d) : null);

test("strengths are normalised: number and unit joined, one spelling per unit, grams as milligrams", () => {
  expect(strengthsIn("Tab. Paracetamol 650 mg")).toEqual(["650mg"]);
  expect(strengthsIn("Tab. Paracetamol 650MG")).toEqual(["650mg"]);
  expect(strengthsIn("Tab. Paracetamol 650 mgs")).toEqual(["650mg"]);
  expect(strengthsIn("Inj. Ceftriaxone 1 g")).toEqual(["1000mg"]);
  expect(strengthsIn("Inj. Ceftriaxone 1 gm")).toEqual(["1000mg"]);
  expect(strengthsIn("Syp. Paracetamol 250 mg / 5 ml")).toEqual(["250mg/5ml"]);
  expect(strengthsIn("Inj. Insulin 40 IU/ml")).toEqual(["40iu/ml"]);
  expect(strengthsIn("Inj. Insulin 40 units/1 ml")).toEqual(["40iu/ml"]);
  expect(strengthsIn("Vitamin B12 500 µg")).toEqual(["500mcg"]);
  expect(strengthsIn("Normal Saline 0.9 % w/v")).toEqual(["0.9%"]);
  expect(strengthsIn("Normal Saline 0.90%")).toEqual(["0.9%"]);
  expect(strengthsIn("Sachet, ORS 21.8g")).toEqual(["21800mg"]);
  expect(strengthsIn("Aspirin + Clopidogrel 75 mg/75 mg")).toEqual(["75mg/75mg"]);
  // A pack size is not read as a strength ("strip of 15").
  expect(strengthsIn("Tab. Paracetamol 650 mg (strip of 15)")).toEqual(["650mg"]);
});

test("every drug on the pick list resolves to exactly its own stock item, and no two items share an identity", () => {
  // The pad lists the drug master itself and posts the chosen item's id, so a
  // pick-list line always names one stock item. Its printed label also reads
  // back to that item and to no other.
  const keys = new Set<string>();
  for (const d of DRUGS) {
    const id = masterIdentity(d);
    if (d.name === "Inhaler, Salbutamol") {
      // Seeded as form "Drops" (HMIS-132): the item contradicts itself, so it is
      // never anyone's exact match. Prescribed from the pick list it still
      // carries its id.
      expect(id, "an item filed under the wrong form").toBeNull();
      continue;
    }
    expect(id, `${d.name} has an identity`).not.toBeNull();
    const key = identityKey(id!);
    expect(keys.has(key), `${d.name} is a distinct product`).toBe(false);
    keys.add(key);
    expect(label(exactStockMatch(drugLabel(d), DRUGS)), `${drugLabel(d)} reads back to itself`).toBe(drugLabel(d));
  }
  expect(drugLabel(byName("Tab. Vitamin B Complex")), "a dash is not a strength").toBe("Tab. Vitamin B Complex");
});

/**
 * HMIS-002's executed cases: each was mapped by the old matcher to a different
 * drug or strength. None is exactly a stocked item, so the counter offers no
 * batch for it (the line waits for the pharmacist's explicit choice) and the pad
 * takes it only as a drug not stocked here.
 */
const NEAR_MATCHES: { written: string; oldWrongMatch: string; nowStocked?: string }[] = [
  { written: "Tab. Iron + Folic Acid (strip of 10)", oldWrongMatch: "Tab. Folic Acid" },
  { written: "Inj. Human Insulin Regular U-100", oldWrongMatch: "Inj. Insulin, Human Regular" },
  { written: "Inj. Insulin Human Regular 100 IU/ml", oldWrongMatch: "Inj. Insulin, Human Regular" },
  { written: "IV Fluid, Normal Saline 3% 500 ml", oldWrongMatch: "IV Fluid, Normal Saline" },
  { written: "IV Fluid, Normal Saline 0.45% 500 ml", oldWrongMatch: "IV Fluid, Normal Saline" },
  { written: "IV Fluid, Dextrose 10% 500 ml", oldWrongMatch: "IV Fluid, Dextrose 5%" },
  { written: "Tab. Aspirin + Clopidogrel 75 mg/75 mg", oldWrongMatch: "Tab. Aspirin" },
  { written: "Tab. Glimepiride + Metformin 2 mg/500 mg", oldWrongMatch: "Tab. Metformin" },
  { written: "Tab. Metformin SR 500 mg", oldWrongMatch: "Tab. Metformin" },
  { written: "Tab. Metformin ER 500 mg", oldWrongMatch: "Tab. Metformin" },
  { written: "Drops, Ciprofloxacin Eye 0.5%", oldWrongMatch: "Drops, Ciprofloxacin Eye" },
  { written: "Tab. Amlodipine 10 mg", oldWrongMatch: "Tab. Amlodipine" },
  { written: "Tab. Metformin 1000 mg", oldWrongMatch: "Tab. Metformin" },
  // Since 14 Nov 2026 the seed stocks these exact products: each resolves to its own item, still never the old wrong one.
  { written: "Inj. Pantoprazole 40 mg (vial)", oldWrongMatch: "Tab. Pantoprazole", nowStocked: "Inj. Pantoprazole 40mg" },
  // Stocked too (Syp. Paracetamol 125mg/5ml), but "(60 ml)" reads as a second strength, so this name is no exact match.
  { written: "Syrup Paracetamol 125 mg/5 ml (60 ml)", oldWrongMatch: "Syp. Paracetamol" },
];

for (const c of NEAR_MATCHES) {
  test(`"${c.written}" is never resolved to another product`, () => {
    const hit = exactStockMatch(c.written, DRUGS);
    expect(label(hit), `not ${drugLabel(byName(c.oldWrongMatch))}`).not.toBe(drugLabel(byName(c.oldWrongMatch)));
    expect(label(hit), c.nowStocked ? `exactly ${c.nowStocked}` : "nor anything else").toBe(c.nowStocked ?? null);
  });
}

test("the same product in other spellings is the same stock item; too little said is no match", () => {
  const same: [string, string][] = [
    ["TAB PARACETAMOL 650MG", "Tab. Paracetamol 650mg"],
    ["Paracetamol 650 mg tablets", "Tab. Paracetamol 650mg"],
    ["Inj. Ceftriaxone 1000 mg", "Inj. Ceftriaxone 1g"],
    ["Syp. Paracetamol 250 mg / 5 ml", "Syp. Paracetamol 250mg/5ml"],
    ["Tab. Amoxicillin and Clavulanate 625 mg", "Tab. Amoxicillin + Clavulanate 625mg"],
    ["Ciprofloxacin 0.3% eye drops", "Drops, Ciprofloxacin Eye 0.3%"],
  ];
  for (const [written, item] of same) expect(label(exactStockMatch(written, DRUGS)), written).toBe(item);
  // No dosage form: tablet or injection cannot be told, so nothing matches.
  expect(exactStockMatch("Paracetamol 650 mg", DRUGS)).toBeNull();
  // A combination is not one of its ingredients.
  expect(exactStockMatch("Cap. Rabeprazole 20 mg", DRUGS)).toBeNull();
});

test("the old Pharmacy pick list: stocked names resolve to their own item, the rest to none", () => {
  // The 17 names doctors picked before prescriptions carried a drug-master id
  // (src/lib/seed/demo-data.ts, Pharmacy services). Older lines carry these
  // names; the counter shows the resolved item to the pharmacist, unchosen.
  const expected: Record<string, string | null> = {
    "Tab. Paracetamol 650 mg (strip of 15)": "Tab. Paracetamol 650mg",
    "Syrup Paracetamol 125 mg/5 ml (60 ml)": null, // 125mg/5ml stocked since 14 Nov 2026, but "(60 ml)" reads as a second strength
    "Tab. Pantoprazole 40 mg (strip of 10)": "Tab. Pantoprazole 40mg",
    "Inj. Pantoprazole 40 mg (vial)": "Inj. Pantoprazole 40mg", // stocked since 14 Nov 2026
    "Inj. Ceftriaxone 1 g (vial)": "Inj. Ceftriaxone 1g",
    "Tab. Amoxicillin + Clavulanate 625 mg (strip of 10)": "Tab. Amoxicillin + Clavulanate 625mg",
    "Inj. Tramadol 50 mg (ampoule)": "Inj. Tramadol 50mg",
    "Inj. Ondansetron 4 mg (ampoule)": "Inj. Ondansetron 4mg", // stocked since 14 Nov 2026
    "IV Fluid, Ringer Lactate 500 ml": "IV Fluid, Ringer Lactate 500ml",
    // The master omits the 0.9%, so the two do not say the same thing: the
    // pharmacist chooses (nothing is assumed about a concentration).
    "IV Fluid, Normal Saline 0.9% 500 ml": null,
    "Tab. Metformin 500 mg (strip of 15)": "Tab. Metformin 500mg",
    "Tab. Amlodipine 5 mg (strip of 15)": "Tab. Amlodipine 5mg",
    "Tab. Calcium + Vitamin D3 (strip of 15)": null, // master carries 500mg, the name none
    "Tab. Iron + Folic Acid (strip of 10)": null, // not stocked; never Folic Acid 5mg
    "ORS Sachet (WHO Formula)": null,
    "Respule, Levosalbutamol 0.63 mg": null, // not stocked
    "Inj. Human Insulin (Regular) 40 IU vial": null, // 40 IU against 40 IU/ml
  };
  for (const [written, item] of Object.entries(expected)) {
    expect(label(exactStockMatch(written, DRUGS)), written).toBe(item);
  }
});

test("a combination's strengths stay with their own ingredients", () => {
  // A two-strength product as a hospital master would carry it: ingredients in
  // the name, their strengths in the same order in the strength column.
  const amloAtor: DrugLike = { id: 101, name: "Tab. Amlodipine + Atorvastatin", form: "Tablet", strength: "5mg + 10mg" };
  const master = [...DRUGS, amloAtor];
  const item = drugLabel(amloAtor);
  expect(item).toBe("Tab. Amlodipine + Atorvastatin 5mg + 10mg");

  // Written as the item reads, or with each strength after its own ingredient.
  expect(label(exactStockMatch(item, master))).toBe(item);
  expect(label(exactStockMatch("Tab. Amlodipine 5 mg + Atorvastatin 10 mg", master))).toBe(item);
  expect(label(exactStockMatch("TAB AMLODIPINE 5MG + ATORVASTATIN 10MG", master))).toBe(item);

  // The strengths swapped: Amlodipine 10 mg with Atorvastatin 5 mg is another product.
  expect(exactStockMatch("Tab. Amlodipine 10 mg + Atorvastatin 5 mg", master)).toBeNull();
  expect(exactStockMatch("Tab. Amlodipine + Atorvastatin 10mg + 5mg", master)).toBeNull();
  // The ingredients swapped with the item's strength order: also another product.
  expect(exactStockMatch("Tab. Atorvastatin 5 mg + Amlodipine 10 mg", master)).toBeNull();
  // The same product written ingredient-first the other way round is not
  // matched either: nothing is assumed about which strength is whose.
  expect(exactStockMatch("Tab. Atorvastatin 10 mg + Amlodipine 5 mg", master)).toBeNull();
  // One strength short, or one more, is not the item.
  expect(exactStockMatch("Tab. Amlodipine 5 mg + Atorvastatin", master)).toBeNull();
  expect(exactStockMatch("Tab. Amlodipine 5 mg + Atorvastatin 10 mg + 10 mg", master)).toBeNull();

  // Two lines of the combination with swapped strengths are not the same drug.
  const lines = [{ drugId: amloAtor.id, drugName: item }];
  const byId = new Map([...BY_ID, [amloAtor.id, amloAtor] as const]);
  expect(samePrescribedDrug({ drugId: null, drugName: "Tab. Amlodipine 10 mg + Atorvastatin 5 mg" }, lines, byId)).toBeNull();
  expect(samePrescribedDrug({ drugId: null, drugName: "Tab. Amlodipine 5 mg + Atorvastatin 10 mg" }, lines, byId)).not.toBeNull();

  // A single strength still reads as a set of words: Amoxicillin + Clavulanate
  // is Clavulanate + Amoxicillin at 625 mg.
  expect(label(exactStockMatch("Tab. Clavulanate + Amoxicillin 625 mg", DRUGS))).toBe("Tab. Amoxicillin + Clavulanate 625mg");
});

test("a strength written in both the name and the strength column is one strength", () => {
  const twice: DrugLike = { id: 201, name: "Tab. Paracetamol 650 mg", form: "Tablet", strength: "650mg" };
  expect(drugLabel(twice), "not printed twice").toBe("Tab. Paracetamol 650 mg");
  expect(identityKey(masterIdentity(twice)!)).toBe(identityKey(masterIdentity(byName("Tab. Paracetamol"))!));
  // A name stating one strength and a column stating another is two strengths, so nobody's match.
  const contradicts: DrugLike = { id: 202, name: "Tab. Paracetamol 500 mg", form: "Tablet", strength: "650mg" };
  expect(exactStockMatch("Tab. Paracetamol 650 mg", [contradicts])).toBeNull();
  expect(exactStockMatch("Tab. Paracetamol 500 mg", [contradicts])).toBeNull();
});

test("a second line of the same drug is recognised, chosen or written; another strength is not", () => {
  const para = byName("Tab. Paracetamol");
  const existing = [
    { drugId: null, drugName: "Tab. Paracetamol 650 mg" },
    { drugId: byName("Tab. Cetirizine").id, drugName: "Tab. Cetirizine 10mg" },
    { drugId: null, drugName: "Tab. Iron + Folic Acid" },
  ];
  expect(samePrescribedDrug({ drugId: para.id, drugName: drugLabel(para) }, existing, BY_ID)?.drugName).toBe(
    "Tab. Paracetamol 650 mg"
  );
  const cet = byName("Tab. Cetirizine");
  expect(samePrescribedDrug({ drugId: cet.id, drugName: drugLabel(cet) }, existing, BY_ID)?.drugName).toBe(
    "Tab. Cetirizine 10mg"
  );
  expect(samePrescribedDrug({ drugId: null, drugName: "tab. iron + folic  acid" }, existing, BY_ID)).not.toBeNull();
  const levo = byName("Tab. Levocetirizine");
  expect(samePrescribedDrug({ drugId: levo.id, drugName: drugLabel(levo) }, existing, BY_ID)).toBeNull();
  expect(samePrescribedDrug({ drugId: null, drugName: "Tab. Paracetamol 500 mg" }, existing, BY_ID)).toBeNull();
});

test("a prescription line takes only listed values and a plausible quantity in the drug's unit", () => {
  const ok = { dose: "1 tab", frequency: "1-0-1", duration: "5 days", quantity: 10, form: "Tablet" };
  expect(prescriptionLineError(ok)).toBeNull();
  for (const dose of DOSE_OPTIONS) expect(prescriptionLineError({ ...ok, dose })).toBeNull();
  for (const f of FREQUENCY_OPTIONS) expect(prescriptionLineError({ ...ok, frequency: f.value })).toBeNull();
  for (const duration of DURATION_OPTIONS) expect(prescriptionLineError({ ...ok, duration })).toBeNull();

  // HMIS-033's executed probe values, and other off-list or out-of-range ones.
  expect(prescriptionLineError({ ...ok, dose: "17 tabs" })).toBe("Choose the dose from the list.");
  expect(prescriptionLineError({ ...ok, frequency: "whenever bored" })).toBe("Choose the frequency from the list.");
  expect(prescriptionLineError({ ...ok, duration: "forever" })).toBe("Choose the duration from the list.");
  expect(prescriptionLineError({ ...ok, dose: "" })).not.toBeNull();
  expect(prescriptionLineError({ ...ok, quantity: 0 })).not.toBeNull();
  expect(prescriptionLineError({ ...ok, quantity: 1.5 })).not.toBeNull();
  expect(prescriptionLineError({ ...ok, quantity: Number.NaN })).not.toBeNull();
  expect(prescriptionLineError({ ...ok, quantity: 99999 })).toMatch(/^99999 tablets is more than one prescription line takes/);
  expect(prescriptionLineError({ ...ok, quantity: MAX_QUANTITY_BY_FORM.Tablet })).toBeNull();
  expect(prescriptionLineError({ ...ok, quantity: MAX_QUANTITY_BY_FORM.Tablet + 1 })).not.toBeNull();
  expect(prescriptionLineError({ ...ok, form: "Syrup", quantity: 21 })).toMatch(/at most 20 bottles/);
  expect(prescriptionLineError({ ...ok, form: null, quantity: maxQuantity(null) + 1 })).toMatch(/units/);

  // The pad names the unit pharmacy issues in.
  expect(quantityLabel("Tablet", true)).toBe("Quantity (tablets)");
  expect(quantityLabel("Injection", true)).toBe("Quantity (vials)");
  expect(quantityLabel(null, true)).toBe("Quantity (units)");
  expect(quantityLabel(null, false)).toBe("Quantity");
  expect(unitNoun("Tablet", 1)).toBe("tablet");
});

test("a stock item chosen for a line written without a unit must fit that line's quantity", () => {
  // HMIS-033 through mapping: 60 written with no unit (meant as ml) is not 60 bottles of syrup.
  const syrup = { form: "Syrup", label: "Syp. Paracetamol 250mg/5ml" };
  expect(mappedQuantityError(60, syrup)).toMatch(
    /^This line asks for 60 in a unit the prescriber did not state, and one line of Syp\. Paracetamol 250mg\/5ml takes at most 20 bottles\./
  );
  expect(mappedQuantityError(60, syrup)).toMatch(/Ask the prescriber to prescribe it again from the drug list\. No stock item was recorded\.$/);
  expect(mappedQuantityError(MAX_QUANTITY_BY_FORM.Syrup, syrup)).toBeNull();
  expect(mappedQuantityError(MAX_QUANTITY_BY_FORM["IV Fluid"] + 1, { form: "IV Fluid", label: "IV Fluid, Normal Saline 500ml" })).not.toBeNull();
  expect(mappedQuantityError(11, { form: "Drops", label: "Drops, Ciprofloxacin Eye 0.3%" })).toMatch(/at most 10 bottles/);
  expect(mappedQuantityError(30, { form: "Tablet", label: "Tab. Folic Acid 5mg" })).toBeNull();
});

test("an expired batch is never the suggested batch, and sits last in the picker", () => {
  const now = new Date(2026, 9, 14, 12, 0);
  const day = 86_400_000;
  const rows = [
    { id: 1, drugId: 3, batchNo: "B003A", expiryAt: new Date(now.getTime() - 20 * day), qtyOnHand: 40 },
    { id: 2, drugId: 3, batchNo: "B003B", expiryAt: new Date(now.getTime() + 240 * day), qtyOnHand: 220 },
    { id: 3, drugId: 3, batchNo: "B003C", expiryAt: new Date(now.getTime() + 30 * day), qtyOnHand: 0 },
  ].map((r) => toStockBatch(r, now));
  const pick = pickBatch(rows, 10);
  expect(pick?.batch.batchNo, "the in-date batch, though the expired one expires first").toBe("B003B");
  expect(pick?.qty).toBe(10);
  expect(pickerBatches(rows).map((b) => b.batchNo), "empty batch left out, expired last").toEqual(["B003B", "B003A"]);
  // Only expired stock: nothing is suggested at all.
  expect(pickBatch([rows[0]], 5)).toBeNull();
});

test("a vitals set or nursing note names who recorded it, or says plainly that nobody was", () => {
  const names = new Map([[3, "Sr. Mary Thomas"]]);
  expect(recordedByText(recorderName(names, 3))).toBe("Recorded by Sr. Mary Thomas");
  expect(recordedByText(recorderName(names, null))).toBe(RECORDER_NOT_RECORDED);
  expect(RECORDER_NOT_RECORDED).toBe("Recorder not recorded");
  // An id with no login behind it is not guessed at.
  expect(recordedByText(recorderName(names, 99))).toBe("Recorder not recorded");
});
