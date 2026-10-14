import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * Password storage: scrypt with a per-password random salt, from Node's own
 * crypto (no dependency). Stored as `scrypt$<salt hex>$<hash hex>`.
 *
 * Async scrypt runs on libuv's thread pool, so a burst of sign-in attempts no
 * longer stalls every other request on the server's event loop.
 */
const KEY_LENGTH = 64;

function derive(password: string, salt: Buffer, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, length, (err, key) => (err ? reject(err) : resolve(key)))
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

/**
 * Compared against when the username does not exist, so an unknown username
 * costs the same scrypt work as a wrong password and the response time does
 * not reveal which usernames are real.
 */
const DUMMY_HASH = `scrypt$${"00".repeat(16)}$${"00".repeat(KEY_LENGTH)}`;

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const [scheme, saltHex, hashHex] = (stored || DUMMY_HASH).split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await derive(password, Buffer.from(saltHex, "hex"), expected.length);
  return !!stored && actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** The one rule a new password must meet. Returned as a message, or null when fine. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return "Use at least 8 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use both letters and numbers.";
  return null;
}
