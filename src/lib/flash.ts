import { cookies } from "next/headers";
import { secureCookies } from "@/lib/deployment";

/**
 * One-shot confirmation messages ("flash"). A server action calls `flash()`
 * just before it redirects; the next render of the app shell reads the cookie
 * and hands it to <Toaster>, which shows it once and clears the cookie.
 *
 * A cookie rather than a query parameter, so a refresh or a shared URL never
 * replays "Patient registered" a second time.
 */
export const FLASH_COOKIE = "rf_flash";

export type FlashTone = "success" | "info" | "warning" | "error";
export type Flash = { id: string; message: string; tone: FlashTone };

export async function flash(message: string, tone: FlashTone = "success") {
  const value: Flash = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, message, tone };
  (await cookies()).set(FLASH_COOKIE, encodeURIComponent(JSON.stringify(value)), {
    path: "/",
    maxAge: 60,
    sameSite: "lax",
    // Readable by the page so the toaster can clear it once shown.
    httpOnly: false,
    secure: secureCookies(),
  });
}

/**
 * The flash as JSON text. A browser's request carries the cookie as `flash()`
 * set it (URI-encoded JSON). But the render that follows a server action's
 * redirect gets it decoded once more: Next forwards the action's cookies to
 * that render through `RequestCookies.toString()`, which drops one layer of
 * encoding, so it arrives as bare JSON. Decoding that again would turn a "%"
 * in the message ("Echo: LV Ejection Fraction (%) must be between 5 and 85.")
 * into a URIError, and the refusal would never be shown. URI-encoded JSON
 * never starts with "{", so the two are told apart safely.
 */
function flashJson(raw: string): string {
  return raw.startsWith("{") ? raw : decodeURIComponent(raw);
}

export async function readFlash(): Promise<Flash | null> {
  const raw = (await cookies()).get(FLASH_COOKIE)?.value;
  if (!raw) return null;
  try {
    const v = JSON.parse(flashJson(raw)) as Flash;
    return typeof v?.message === "string" && typeof v?.id === "string" ? v : null;
  } catch {
    return null;
  }
}
