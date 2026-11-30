/**
 * De-identification before any text reaches a model (local or online). Pure.
 *
 * What is removed: the patient's name (whole, and each word of it of three
 * letters or more), the attendant's name, the UHID, phone numbers, Aadhaar
 * numbers, the address (whole, and each comma-separated part of it of four
 * characters or more), e-mail addresses, and any long run of digits. Known
 * values are replaced first, then patterns, so a number written in a note in
 * another format is still caught. Each is replaced by a bracketed placeholder
 * ([PATIENT], [UHID], [PHONE], [ID], [ADDRESS], [EMAIL], [NUMBER]) the prompts
 * explain to the model.
 *
 * What is kept: age (as a band once 90 or over) and sex, and the clinical
 * content. Dates of care are kept (clinically needed); see docs/AI.md.
 *
 * Over-redaction is accepted: a patient called "Ganga" also removes the river
 * from a note. Under-redaction is the failure that matters, so the online
 * path also runs `identifierLeaks` on the final text and refuses to send when
 * anything known is still there.
 */

export type PatientIdentifiers = {
  name?: string | null;
  uhid?: string | null;
  phone?: string | null;
  address?: string | null;
  aadhaar?: string | null;
  /** Attendants, relatives and other people named on the record. */
  otherNames?: readonly (string | null | undefined)[];
  /** Other phone numbers on the record (the attendant's). */
  otherPhones?: readonly (string | null | undefined)[];
};

export const PLACEHOLDERS = {
  patient: "[PATIENT]",
  person: "[PERSON]",
  uhid: "[UHID]",
  phone: "[PHONE]",
  id: "[ID]",
  address: "[ADDRESS]",
  email: "[EMAIL]",
  number: "[NUMBER]",
} as const;

/** Explained to the model in every system prompt. */
export const PLACEHOLDER_NOTE =
  "Identifiers were removed before you received this text and replaced by placeholders in square brackets ([PATIENT], [PERSON], [UHID], [PHONE], [ID], [ADDRESS], [EMAIL], [NUMBER]). Never try to guess them, and never write a name, phone number, address or ID number in your answer; refer to the patient as \"the patient\".";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Name words worth removing on their own: three letters or more, not an honorific. */
const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "dr", "smt", "shri", "sri", "selvi", "thiru", "master", "baby", "late", "mrs.", "mr."]);

function nameWords(name: string): string[] {
  return name
    .split(/[\s.,]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !HONORIFICS.has(w.toLowerCase()));
}

/** The digits of a value, for matching a number however it is spaced. */
const digitsOf = (s: string) => s.replace(/\D/g, "");

/** A pattern matching these digits with any spaces, dashes or dots between them (and an optional +91 or 0 before a phone). */
function spacedDigits(digits: string): RegExp {
  return new RegExp(`(?<!\\d)${digits.split("").map(escape).join("[\\s.-]?")}(?!\\d)`, "g");
}

type Rule = { re: RegExp; to: string };

function knownRules(ids: PatientIdentifiers): Rule[] {
  const rules: Rule[] = [];
  const addText = (value: string | null | undefined, to: string, partsMin: number, split: RegExp | null) => {
    const v = (value ?? "").trim();
    if (!v) return;
    rules.push({ re: new RegExp(escape(v), "gi"), to });
    if (split) {
      for (const part of v.split(split).map((p) => p.trim())) {
        if (part.length >= partsMin) rules.push({ re: new RegExp(`(?<![\\p{L}\\p{N}])${escape(part)}(?![\\p{L}\\p{N}])`, "giu"), to });
      }
    }
  };
  const addName = (value: string | null | undefined, to: string) => {
    const v = (value ?? "").trim();
    if (!v) return;
    rules.push({ re: new RegExp(escape(v), "gi"), to });
    for (const w of nameWords(v)) rules.push({ re: new RegExp(`(?<![\\p{L}])${escape(w)}(?![\\p{L}])`, "giu"), to });
  };
  const addDigits = (value: string | null | undefined, to: string, min: number) => {
    const d = digitsOf(value ?? "");
    if (d.length < min) return;
    rules.push({ re: spacedDigits(d), to });
    // A phone written with its country code or trunk zero: the last ten digits.
    if (d.length > 10) rules.push({ re: spacedDigits(d.slice(-10)), to });
  };

  addText(ids.uhid, PLACEHOLDERS.uhid, Infinity, null);
  addDigits(ids.aadhaar, PLACEHOLDERS.id, 8);
  addDigits(ids.phone, PLACEHOLDERS.phone, 6);
  for (const p of ids.otherPhones ?? []) addDigits(p, PLACEHOLDERS.phone, 6);
  addText(ids.address, PLACEHOLDERS.address, 4, /[,;\n]+/);
  addName(ids.name, PLACEHOLDERS.patient);
  for (const n of ids.otherNames ?? []) addName(n, PLACEHOLDERS.person);
  // Longest first, so a whole value is replaced before its parts.
  return rules.sort((a, b) => b.re.source.length - a.re.source.length);
}

/** Identifier patterns that need no known value. */
const PATTERN_RULES: Rule[] = [
  // The hospital's UHID (RFH/2026/00042) and any similar ABC/2026/123 code.
  { re: /\b[A-Z]{2,5}\/\d{4}\/\d{3,7}\b/g, to: PLACEHOLDERS.uhid },
  { re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, to: PLACEHOLDERS.email },
  // Aadhaar: twelve digits, often in groups of four.
  { re: /(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g, to: PLACEHOLDERS.id },
  // Indian mobile numbers: optional +91 / 91 / 0, then ten digits starting 6 to 9.
  { re: /(?<![\d+])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, to: PLACEHOLDERS.phone },
  // Landlines with an STD code: 0xx-xxxxxxxx.
  { re: /(?<!\d)0\d{2,4}[\s-]\d{6,8}(?!\d)/g, to: PLACEHOLDERS.phone },
  // Any other run of nine or more digits (account, card or ID numbers).
  { re: /(?<!\d)\d{9,}(?!\d)/g, to: PLACEHOLDERS.number },
];

export type Deidentified = { text: string; redactions: number };

/** The text with every known identifier and identifier pattern replaced. */
export function deidentify(text: string, ids: PatientIdentifiers = {}): Deidentified {
  let out = text;
  let redactions = 0;
  for (const rule of [...knownRules(ids), ...PATTERN_RULES]) {
    out = out.replace(rule.re, () => {
      redactions++;
      return rule.to;
    });
  }
  return { text: out, redactions };
}

/**
 * Known identifiers still present in a text (the last check before anything
 * is sent online): which kinds, never the values. Empty when none is found.
 */
export function identifierLeaks(text: string, ids: PatientIdentifiers): string[] {
  const leaks = new Set<string>();
  const lower = text.toLowerCase();
  const name = (ids.name ?? "").trim();
  if (name && nameWords(name).some((w) => new RegExp(`(?<![\\p{L}])${escape(w)}(?![\\p{L}])`, "iu").test(text))) leaks.add("name");
  for (const n of ids.otherNames ?? []) {
    const v = (n ?? "").trim();
    if (v && nameWords(v).some((w) => new RegExp(`(?<![\\p{L}])${escape(w)}(?![\\p{L}])`, "iu").test(text))) leaks.add("other name");
  }
  if (ids.uhid?.trim() && lower.includes(ids.uhid.trim().toLowerCase())) leaks.add("UHID");
  const digits = digitsOf(text);
  const has = (v: string | null | undefined, min: number) => {
    const d = digitsOf(v ?? "");
    return d.length >= min && (digits.includes(d) || (d.length > 10 && digits.includes(d.slice(-10))));
  };
  if (has(ids.phone, 6) || (ids.otherPhones ?? []).some((p) => has(p, 6))) leaks.add("phone");
  if (has(ids.aadhaar, 8)) leaks.add("Aadhaar");
  const address = (ids.address ?? "").trim();
  if (
    address &&
    address
      .split(/[,;\n]+/)
      .map((p) => p.trim())
      .some((p) => p.length >= 4 && new RegExp(`(?<![\\p{L}\\p{N}])${escape(p)}(?![\\p{L}\\p{N}])`, "iu").test(text))
  )
    leaks.add("address");
  if (/(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/.test(text)) leaks.add("12-digit number");
  return [...leaks];
}

/** Age and sex as the model sees them: "54-year-old male"; 90 and over as a band. */
export function ageSexLine(age: number | null | undefined, sex: string | null | undefined): string {
  const s = sex === "M" ? "male" : sex === "F" ? "female" : "patient";
  if (age === null || age === undefined || !Number.isFinite(age) || age < 0) return `Adult ${s} (age not recorded)`;
  if (age >= 90) return `${s === "patient" ? "Patient" : s.charAt(0).toUpperCase() + s.slice(1)} aged 90 or over`;
  return `${age}-year-old ${s}`;
}
