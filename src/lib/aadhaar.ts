/**
 * The Aadhaar number's rules (owner decisions, 24 Nov 2026). Pure, with no
 * server imports: the forms, the actions and the tests share them.
 *
 * A valid number is 12 digits, the first 2 to 9, whose last digit is the
 * Verhoeff check digit of the first eleven. The clerk may type spaces or
 * hyphens between the groups (XXXX XXXX XXXX, XXXX-XXXX-XXXX); they are
 * dropped before anything else. Any other character makes it invalid.
 *
 * The number is shown masked everywhere (XXXX XXXX 1234). Only the
 * administrator's "Show full Aadhaar" decrypts it, and nothing here does.
 */

/** Verhoeff's multiplication table (the dihedral group D5). */
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
/** Verhoeff's permutation table. */
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
/** Verhoeff's inverse table. */
const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

/** Does this string of digits end in its correct Verhoeff check digit? */
export function verhoeffValid(digits: string): boolean {
  if (!/^[0-9]+$/.test(digits)) return false;
  let c = 0;
  const rev = digits.split("").reverse();
  for (let i = 0; i < rev.length; i++) c = D[c][P[i % 8][Number(rev[i])]];
  return c === 0;
}

/** The Verhoeff check digit to append to this string of digits. */
export function verhoeffCheckDigit(digits: string): string {
  if (!/^[0-9]+$/.test(digits)) throw new Error("digits only");
  let c = 0;
  const rev = digits.split("").reverse();
  for (let i = 0; i < rev.length; i++) c = D[c][P[(i + 1) % 8][Number(rev[i])]];
  return String(INV[c]);
}

/** What was typed without the spaces and hyphens between groups. Nothing else is changed. */
export function normalizeAadhaar(input: string): string {
  return String(input ?? "").replace(/[\s-]+/g, "");
}

export type AadhaarProblem = "required" | "invalid";

/**
 * Why this input is not a valid Aadhaar number, or null when it is. Blank is
 * "required" (the caller decides whether a blank is allowed); anything else
 * that is not 12 digits starting 2 to 9 with a correct Verhoeff check digit
 * is "invalid".
 */
export function aadhaarProblem(input: string): AadhaarProblem | null {
  const n = normalizeAadhaar(input);
  if (n === "") return "required";
  if (!/^[2-9][0-9]{11}$/.test(n)) return "invalid";
  if (!verhoeffValid(n)) return "invalid";
  return null;
}

/** The last four digits of a valid number, for the masked display. */
export function aadhaarLast4(normalized: string): string {
  return normalized.slice(-4);
}

/** The only way the number is shown outside the administrator's reveal. */
export function maskAadhaar(last4: string): string {
  return `XXXX XXXX ${last4}`;
}

/** The full number in its printed grouping (the administrator's reveal only). */
export function groupAadhaar(normalized: string): string {
  return normalized.replace(/^(\d{4})(\d{4})(\d{4})$/, "$1 $2 $3");
}

/** Shown for a patient with no number on record. */
export const AADHAAR_NOT_RECORDED = "Aadhaar: not recorded";
/** Added for a patient the casualty quick registration registered without one. */
export const AADHAAR_NOT_RECORDED_CASUALTY = "Aadhaar: not recorded — registered via Casualty";

/** Under the field on the public demo. */
export const AADHAAR_DEMO_WARNING = "Demo site: do not enter a real Aadhaar number.";

/**
 * Why a save was refused, by the code the form comes back with
 * (`?aadhaar=<code>`). The number itself never comes back.
 */
export const AADHAAR_MESSAGES = {
  required: "Aadhaar number is required. Type the patient's 12-digit Aadhaar number.",
  invalid:
    "Enter a valid 12-digit Aadhaar number. It starts with a digit from 2 to 9 and its last digit is a check digit; check it against the card and type it again.",
  key: "Aadhaar can't be saved until the encryption key is configured. Ask the administrator; nothing was saved.",
  duplicate: "A patient with this Aadhaar number is already registered",
} as const;
export type AadhaarRefusal = keyof typeof AADHAAR_MESSAGES;

export function aadhaarRefusal(code: string | undefined): AadhaarRefusal | null {
  return code && code in AADHAAR_MESSAGES ? (code as AadhaarRefusal) : null;
}
