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

/* ── Password rule (HMIS-150) ─────────────────────────────────────────────── */

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** The rule in one line, for form hints and the Security page. */
export const PASSWORD_RULE =
  "At least 10 characters, with letters and numbers. Not a common password, the username or the person's name.";

/**
 * Words people build guessable passwords from. A password that is one of these
 * with only digits or symbols around it ("Welcome@2026", "hospital12345") is
 * refused, whatever its length. Lower case, letters only.
 */
const GUESSABLE_WORDS = new Set([
  "password", "passwd", "pass", "passcode", "secret", "changeme", "default", "letmein", "welcome", "hello",
  "login", "user", "admin", "administrator", "root", "guest", "test", "demo", "master", "manager",
  "qwerty", "qwertyuiop", "asdf", "asdfgh", "asdfghjkl", "zxcvbn", "zxcvbnm", "abc", "abcd", "abcde", "abcdef",
  "abcdefg", "abcdefgh", "abcdefghi", "abcdefghij", "iloveyou", "monkey", "dragon", "sunshine", "princess",
  "football", "cricket", "india", "bharat", "summer", "winter", "spring", "autumn",
  "hospital", "health", "healthcare", "clinic", "doctor", "nurse", "medical", "patient", "pharmacy",
  "reception", "frontdesk", "billing", "rfhealth", "rfhospital", "rapdfly",
]);

/** Whole passwords (lower case, letters and digits only) that are on every guessing list. */
const GUESSABLE_PASSWORDS = new Set([
  "1q2w3e4r5t", "1q2w3e4r5t6y", "q1w2e3r4t5", "q1w2e3r4t5y6", "1qaz2wsx3edc", "zaq12wsx", "zaq1xsw2cde3",
  "a1b2c3d4e5", "a1b2c3d4e5f6", "1a2b3c4d5e", "qazwsx123456", "qwe123qwe123", "abc123abc123",
]);

/** Lower case, letters and digits only: "Pass@word 123" → "password123". */
function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Too common or too simple to survive a guessing list. */
export function isGuessablePassword(password: string): boolean {
  const n = normalise(password);
  if (GUESSABLE_PASSWORDS.has(n)) return true;
  // Fewer than five different characters ("aaaa1111aa", "ab12ab12ab").
  if (new Set(password.toLowerCase()).size < 5) return true;
  // A guessable word with only digits around it ("welcome2026", "2026admin"),
  // or a run of digits with a letter or two ("a123456789").
  const core = n.replace(/^\d+/, "").replace(/\d+$/, "");
  return core.length < 3 || GUESSABLE_WORDS.has(core);
}

/**
 * The rule a new password must meet. Returned as a message, or null when fine.
 * `who` is the login it is for: a password containing its username or a part
 * of the person's name is refused.
 */
export function passwordProblem(
  password: string,
  who: { username?: string | null; name?: string | null } = {}
): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use both letters and numbers.";
  if (isGuessablePassword(password)) return "This password is too common or too simple. Choose one that is harder to guess.";
  const n = normalise(password);
  const username = normalise(who.username ?? "");
  // Name parts of four letters or more; titles ("Dr.", "Sr.") are shorter.
  const nameParts = (who.name ?? "").split(/\s+/).map(normalise).filter((part) => part.length >= 4);
  if ((username.length >= 3 && n.includes(username)) || nameParts.some((part) => n.includes(part))) {
    return "Do not use the username or the person's name in the password.";
  }
  return null;
}
