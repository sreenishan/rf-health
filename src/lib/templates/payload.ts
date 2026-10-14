/**
 * Template payload marshalling. Deliberately lives OUTSIDE
 * `@/components/template-form`, which carries a `"use client"` directive:
 * Next's flight loader rewrites every export of a client module into a client
 * reference, so calling one from a server action throws
 * "It's not possible to invoke a client function from the server".
 *
 * Server actions import this module. `<TemplateForm>` renders the matching
 * `f_<key>` input names.
 */

/** Field-name prefix shared by the renderer and every server action. */
export const FIELD_PREFIX = "f_";

/**
 * Payload key recording which form a consultation-template note was written
 * in: "consult" (the first consultation) or "round" (a ward round). Set by the
 * server action, never taken from a form. Notes saved before it existed are
 * told apart by the keys they carry (see `noteMode`).
 */
export const NOTE_MODE_KEY = "_mode";

/**
 * Pull `f_*` inputs out of a submitted FormData into a clinical note payload.
 * Keys starting with "_" are reserved for the specialty field snapshot (see
 * ./specialty-fields) and are never taken from a form.
 */
export function collectTemplatePayload(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) {
    const key = k.slice(FIELD_PREFIX.length);
    if (k.startsWith(FIELD_PREFIX) && !key.startsWith("_") && typeof v === "string" && v.trim() !== "") {
      out[key] = v.trim();
    }
  }
  return out;
}
