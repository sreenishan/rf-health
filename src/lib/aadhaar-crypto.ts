import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { aadhaarLast4 } from "@/lib/aadhaar";

/**
 * Sealing the Aadhaar number (owner decisions, 24 Nov 2026). Server only: it
 * reads the key from the environment and is imported by server actions and
 * server components, never by a client component.
 *
 * The key is AADHAAR_ENCRYPTION_KEY: 32 random bytes, base64. It is never
 * logged, printed or sent anywhere. With the key missing or malformed nothing
 * is sealed and nothing is opened (readAadhaarKey returns null): the caller
 * refuses the save with AADHAAR_MESSAGES.key, and never stores the number in
 * clear instead.
 *
 * - Encryption: AES-256-GCM with that key, a random 96-bit IV per number, and
 *   the 128-bit auth tag stored beside it. The patient's id is bound in as
 *   additional authenticated data, so a ciphertext copied onto another
 *   patient's row does not open.
 * - Duplicate check: HMAC-SHA256 of the normalised number under a separate
 *   subkey derived from the same secret with HKDF-SHA256, so the stored
 *   digest is useless without the secret and the encryption key is never
 *   used for anything but encryption.
 * - key_version: the version of the key that sealed the row. Only version 1
 *   exists; a row of any other version is refused when opened.
 */

export const AADHAAR_KEY_VERSION = 1;
export const AADHAAR_KEY_ENV = "AADHAAR_ENCRYPTION_KEY";

const HKDF_SALT = Buffer.from("rf-health/aadhaar", "utf8");
const HKDF_HMAC_INFO = Buffer.from("rf-health/aadhaar/hmac/v1", "utf8");

export type AadhaarKey = { version: number; enc: Buffer; mac: Buffer };

/**
 * The key from the environment, or null when it is missing or is not 32 bytes
 * of base64 (standard or URL-safe, padded or not). Never throws, never logs.
 */
export function readAadhaarKey(env: Record<string, string | undefined> = process.env): AadhaarKey | null {
  const raw = (env[AADHAAR_KEY_ENV] ?? "").trim();
  if (!raw) return null;
  const std = raw.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]+$/.test(std)) return null;
  const bytes = Buffer.from(std, "base64");
  // The bytes encode back to exactly what was given: no stray characters dropped.
  if (bytes.length !== 32 || bytes.toString("base64").replace(/=+$/, "") !== std) return null;
  const mac = Buffer.from(hkdfSync("sha256", bytes, HKDF_SALT, HKDF_HMAC_INFO, 32));
  return { version: AADHAAR_KEY_VERSION, enc: bytes, mac };
}

/** The keyed digest of a normalised number: the duplicate check's value. */
export function aadhaarHmac(normalized: string, key: AadhaarKey): string {
  return createHmac("sha256", key.mac).update(normalized, "utf8").digest("hex");
}

function aad(patientId: number): Buffer {
  return Buffer.from(`rf-health:aadhaar:patient:${patientId}`, "utf8");
}

export type SealedAadhaar = {
  aadhaarCiphertext: string;
  aadhaarIv: string;
  aadhaarTag: string;
  keyVersion: number;
  aadhaarLast4: string;
  aadhaarHmac: string;
};

/** Seal a valid, normalised number for this patient's row. */
export function sealAadhaar(normalized: string, patientId: number, key: AadhaarKey): SealedAadhaar {
  if (!/^[0-9]{12}$/.test(normalized)) throw new Error("sealAadhaar: not a normalised number");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key.enc, iv, { authTagLength: 16 });
  cipher.setAAD(aad(patientId));
  const ct = Buffer.concat([cipher.update(normalized, "utf8"), cipher.final()]);
  return {
    aadhaarCiphertext: ct.toString("base64"),
    aadhaarIv: iv.toString("base64"),
    aadhaarTag: cipher.getAuthTag().toString("base64"),
    keyVersion: key.version,
    aadhaarLast4: aadhaarLast4(normalized),
    aadhaarHmac: aadhaarHmac(normalized, key),
  };
}

/**
 * Open a sealed row: the 12 digits, or null when it does not open (another
 * key or key version, another patient's row, altered bytes). Never throws.
 */
export function openAadhaar(
  row: Pick<SealedAadhaar, "aadhaarCiphertext" | "aadhaarIv" | "aadhaarTag" | "keyVersion" | "aadhaarHmac">,
  patientId: number,
  key: AadhaarKey
): string | null {
  if (row.keyVersion !== key.version) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key.enc, Buffer.from(row.aadhaarIv, "base64"), { authTagLength: 16 });
    decipher.setAAD(aad(patientId));
    decipher.setAuthTag(Buffer.from(row.aadhaarTag, "base64"));
    const out = Buffer.concat([decipher.update(Buffer.from(row.aadhaarCiphertext, "base64")), decipher.final()]).toString("utf8");
    if (!/^[0-9]{12}$/.test(out)) return null;
    // The digest on the row matches what opened (a row put together from two others does not).
    const want = Buffer.from(aadhaarHmac(out, key), "hex");
    const have = Buffer.from(row.aadhaarHmac, "hex");
    if (want.length !== have.length || !timingSafeEqual(want, have)) return null;
    return out;
  } catch {
    return null;
  }
}
