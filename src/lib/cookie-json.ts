/**
 * Reading back cookie values that were written as `encodeURIComponent(...)`.
 *
 * A browser's request carries such a cookie exactly as it was set (URI-encoded).
 * But the render that follows a server action's redirect gets it one layer of
 * encoding lighter: Next forwards the action's cookies to that render through
 * `RequestCookies.toString()`, which drops one layer, so the value arrives
 * already decoded. Decoding it again would turn a "%" in the text ("Echo: LV
 * Ejection Fraction (%)") into a URIError, and the value would be lost.
 *
 * Pure (no Next imports), so the rules specs can unit-test it.
 */

/**
 * The JSON text of a cookie written as `encodeURIComponent(JSON.stringify(x))`.
 * URI-encoded JSON never starts with "{" or "[" (both are encoded, to %7B and
 * %5B), so a value starting with either is already plain JSON and is used as
 * it is; anything else is decoded once.
 */
export function cookieJson(raw: string): string {
  return raw.startsWith("{") || raw.startsWith("[") ? raw : decodeURIComponent(raw);
}

/**
 * `JSON.parse` of a cookie written as `encodeURIComponent(JSON.stringify(x))`,
 * whichever form it arrives in. Null for a missing, empty or unreadable value;
 * never throws.
 */
export function parseCookieJson(raw: string | undefined | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(cookieJson(raw)) as unknown;
  } catch {
    return null;
  }
}

/**
 * Free text from a cookie written as `encodeURIComponent(text)`, whichever form
 * it arrives in. `encodeURIComponent` output holds only A-Z a-z 0-9 - _ . ! ~ *
 * ' ( ) and "%XX" escapes, so a value with any other character (a space, a
 * bare "%") is already plain text and is returned as it is. Otherwise it is
 * decoded once, falling back to the value itself if that fails. Never throws.
 */
export function cookieText(raw: string | undefined | null): string {
  if (!raw) return "";
  if (/[^A-Za-z0-9\-_.!~*'()%]|%(?![0-9A-Fa-f]{2})/.test(raw)) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
