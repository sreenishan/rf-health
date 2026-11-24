import { randomInt } from "node:crypto";

/**
 * Synthetic Aadhaar numbers for tests that register patients. Register Patient
 * requires a valid number (12 digits, first digit 2-9, Verhoeff check digit)
 * and refuses one already held by another patient, so every call returns a
 * fresh random number: runs never collide on the duplicate check.
 */

// Verhoeff tables: multiplication in the dihedral group D5, the position
// permutation, and the inverse.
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
const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

/** The Verhoeff check digit for a string of digits (without its check digit). */
function checkDigit(digits: string): number {
  let c = 0;
  const rev = [...digits].reverse();
  for (let i = 0; i < rev.length; i++) c = D[c][P[(i + 1) % 8][Number(rev[i])]];
  return INV[c];
}

/** True when the digits (check digit included) pass the Verhoeff check. */
function verhoeffOk(digits: string): boolean {
  let c = 0;
  const rev = [...digits].reverse();
  for (let i = 0; i < rev.length; i++) c = D[c][P[i % 8][Number(rev[i])]];
  return c === 0;
}

/** A valid Aadhaar number as the contract defines it; spaces and hyphens allowed. */
export function isValidAadhaar(s: string): boolean {
  const digits = s.replace(/[\s-]/g, "");
  return /^[2-9]\d{11}$/.test(digits) && verhoeffOk(digits);
}

/** A random valid Aadhaar number, "NNNN NNNN NNNN", different on every call. */
export function testAadhaar(): string {
  let body = String(randomInt(2, 10));
  for (let i = 0; i < 10; i++) body += String(randomInt(0, 10));
  const n = body + String(checkDigit(body));
  return `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
}
