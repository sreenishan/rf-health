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

/** Pull `f_*` inputs out of a submitted FormData into a clinical note payload. */
export function collectTemplatePayload(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) {
    if (k.startsWith(FIELD_PREFIX) && typeof v === "string" && v.trim() !== "") {
      out[k.slice(FIELD_PREFIX.length)] = v.trim();
    }
  }
  return out;
}
