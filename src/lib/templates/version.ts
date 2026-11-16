import type { ClinicalTemplate } from "./types";
import { TEMPLATE_VERSION_HASHES } from "./versions";

/**
 * Template versions (Specialty EMR Phase 1, migration 0019).
 *
 * Every clinical template carries a `version`. Its content (everything in it,
 * the version included) hashes to one value, recorded per key and version in
 * ./versions.ts. The registry checks each template against that manifest when
 * it loads (`assertTemplateVersion`), so editing a template's content without
 * bumping its version, or bumping it without recording the new hash, fails
 * loudly instead of quietly changing how signed notes read.
 *
 * When a templated note is signed, the definition it was written in is stored
 * once in `clinical_template_version` (keyed by this hash) and the note keeps
 * its id (`clinical_note.template_version_id`), so the note always reads in
 * the definition it was signed with (`@/lib/template-versions`).
 *
 * Pure (no Node built-ins): the hash is a plain SHA-256 so this module can load
 * anywhere the registry does.
 */

/** JSON with object keys sorted at every level: the same content always gives the same text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/* ── SHA-256 (FIPS 180-4), over the UTF-8 bytes of a string ──────────────── */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function sha256Hex(text: string): string {
  const bytes = utf8(text);
  const bitLength = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(padded.length - 4, bitLength >>> 0);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, "0")).join("");
}

/** The content hash of a template: SHA-256 of its canonical JSON (the version is part of the content). */
export function templateHash(t: ClinicalTemplate): string {
  return sha256Hex(canonicalJson(t));
}

/**
 * Refuse a template whose content does not match the hash recorded for its
 * version in ./versions.ts: its content changed without a version bump, or
 * its version was bumped without the new hash being recorded.
 */
export function assertTemplateVersion(
  t: ClinicalTemplate,
  manifest: Record<string, Record<number, string>> = TEMPLATE_VERSION_HASHES
): ClinicalTemplate {
  if (!Number.isInteger(t.version) || t.version < 1) {
    throw new Error(`Template ${t.key}: it needs a whole-number version of 1 or more.`);
  }
  const recorded = manifest[t.key]?.[t.version];
  const actual = templateHash(t);
  if (!recorded) {
    throw new Error(
      `Template ${t.key} version ${t.version} is not recorded in src/lib/templates/versions.ts (its hash is ${actual}).`
    );
  }
  if (recorded !== actual) {
    throw new Error(
      `Template ${t.key} version ${t.version} changed without a version bump: bump "version" and record the new hash (${actual}) in src/lib/templates/versions.ts.`
    );
  }
  return t;
}
