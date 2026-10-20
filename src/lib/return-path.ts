/**
 * The screen a print's back link may return to (UI-12): an in-app path, or
 * nothing. Pure, so the print toolbar and the specs use the same check.
 *
 * Refused: anything empty or longer than 512 characters; any control
 * character, space, DEL or backslash anywhere (browsers drop tabs and line
 * breaks from a URL and read a backslash as a slash, which is how
 * "/<tab>/evil.example" turns into "//evil.example"); anything that does not
 * start with a single "/"; anything that does not resolve on this origin; a
 * path that, unescaped, holds any of those characters or starts with "//";
 * and a print, the sign-in page or an API route. What is returned is the
 * resolved path, query and hash, never the value as given.
 */
const BASE = "http://in.app";
const MAX = 512;
/** C0 controls, space, DEL, C1 controls, backslash. */
const UNSAFE = /[\u0000- \u007f-\u009f\\]/;

export function inAppReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || value === "" || value.length > MAX) return null;
  if (UNSAFE.test(value)) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (UNSAFE.test(path) || path.startsWith("//")) return null;
  if (/^\/(print|login|api)(\/|$)/i.test(path)) return null;
  return url.pathname + url.search + url.hash;
}
