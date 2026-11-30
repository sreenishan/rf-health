import { cookies } from "next/headers";
import { secureCookies } from "@/lib/deployment";
import { cookieJson } from "@/lib/cookie-json";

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

export async function readFlash(): Promise<Flash | null> {
  const raw = (await cookies()).get(FLASH_COOKIE)?.value;
  if (!raw) return null;
  try {
    const v = JSON.parse(cookieJson(raw)) as Flash;
    return typeof v?.message === "string" && typeof v?.id === "string" ? v : null;
  } catch {
    return null;
  }
}
