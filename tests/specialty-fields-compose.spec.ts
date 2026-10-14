import { expect, test } from "@playwright/test";
import {
  SNAPSHOT_FIELDS_KEY,
  SNAPSHOT_TITLE_KEY,
  composeNotePayload,
  readFieldSnapshot,
  readShownFields,
  shownFieldsValue,
  type SpecialtyField,
} from "../src/lib/templates/specialty-fields";

/**
 * How a note's specialty fields are saved (`composeNotePayload`), checked
 * without a browser: the server files a value only under the definition the
 * clinician's form showed, and refuses a note whose fields changed while it
 * was open. Pure functions only; nothing is read from or written to the demo.
 */

const EF: SpecialtyField = { key: "sf_ejection_fraction", label: "Ejection fraction", type: "number", unit: "%", required: true, active: true };
const NYHA: SpecialtyField = { key: "sf_nyha_class", label: "NYHA class", type: "select", options: ["I", "II", "III", "IV"], required: false, active: true };

const cardiology = (fields: SpecialtyField[], asked = true) => ({ title: "Cardiology", fields, asked });
/** What the form posts as `SHOWN_FIELDS_INPUT`, read back as the server does. */
const shown = (fields: SpecialtyField[]) => readShownFields(shownFieldsValue(fields));

const posted = { chief_complaint: "Breathlessness on exertion for three weeks.", sf_ejection_fraction: "35", sf_nyha_class: "III" };

test("values are saved with a snapshot of exactly the definitions the form showed", () => {
  const note = composeNotePayload(posted, cardiology([EF, NYHA]), shown([EF, NYHA]));
  expect(note.ok).toBe(true);
  if (!note.ok) return;
  expect(note.hasValues).toBe(true);
  expect(note.payload.sf_ejection_fraction).toBe("35");
  expect(note.payload[SNAPSHOT_TITLE_KEY]).toBe("Cardiology");
  const snapshot = readFieldSnapshot(note.payload);
  expect(snapshot?.fields.map((f) => [f.label, f.unit])).toEqual([
    ["Ejection fraction", "%"],
    ["NYHA class", undefined],
  ]);
});

test("a unit, label or list changed while the form was open refuses the note", () => {
  for (const edited of [
    { ...EF, unit: "ratio" },
    { ...EF, label: "LV ejection fraction" },
  ]) {
    const note = composeNotePayload(posted, cardiology([edited, NYHA]), shown([EF, NYHA]));
    expect(note).toEqual({
      ok: false,
      error: "The Cardiology fields changed while this note was open. Check them and sign again.",
    });
  }
  const relisted = composeNotePayload(posted, cardiology([EF, { ...NYHA, options: ["I", "II", "III"] }]), shown([EF, NYHA]));
  expect(relisted.ok).toBe(false);
});

test("a field added while the form was open refuses the note, so it is seen before signing", () => {
  const added: SpecialtyField = { key: "sf_murmur", label: "Murmur", type: "text", required: false, active: true };
  const note = composeNotePayload(posted, cardiology([EF, NYHA, added]), shown([EF, NYHA]));
  expect(note.ok).toBe(false);
});

test("a field deactivated while the form was open keeps what was typed into it", () => {
  const note = composeNotePayload(posted, cardiology([{ ...EF, active: false }, NYHA]), shown([EF, NYHA]));
  expect(note.ok).toBe(true);
  if (!note.ok) return;
  expect(note.payload.sf_ejection_fraction).toBe("35");
  expect(readFieldSnapshot(note.payload)?.fields.map((f) => f.key)).toEqual([EF.key, NYHA.key]);
});

test("a required field left empty refuses the note with its name", () => {
  const note = composeNotePayload({ ...posted, sf_ejection_fraction: "" }, cardiology([EF, NYHA]), shown([EF, NYHA]));
  expect(note).toEqual({ ok: false, error: "Enter Ejection fraction before signing: it is required in Cardiology notes." });
});

test("nothing is taken for a field the form did not show, nor for a reserved key", () => {
  const note = composeNotePayload(
    { ...posted, [SNAPSHOT_FIELDS_KEY]: "[]", sf_nyha_class: "II" },
    cardiology([EF, { ...NYHA, active: false }]),
    shown([EF])
  );
  expect(note.ok).toBe(true);
  if (!note.ok) return;
  expect(note.payload.sf_nyha_class).toBeUndefined();
  expect(readFieldSnapshot(note.payload)?.fields.map((f) => f.key)).toEqual([EF.key]);
});

test("a form that showed fields the master no longer has under this specialty is refused", () => {
  expect(composeNotePayload(posted, null, shown([EF])).ok).toBe(false);
  const plain = composeNotePayload({ chief_complaint: posted.chief_complaint }, null, []);
  expect(plain).toEqual({ ok: true, payload: { chief_complaint: posted.chief_complaint }, hasValues: true });
});
