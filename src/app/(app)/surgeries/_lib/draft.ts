import { cookies } from "next/headers";
import { secureCookies } from "@/lib/deployment";

/**
 * The reason typed on the reschedule form, held for one round trip when the
 * new slot clashes, so the form comes back filled in. A cookie rather than a
 * query parameter: it is free text and must not land in a URL, a server log or
 * the browser history (the same rule as the booking reason, see booking-draft).
 */
const REASON_COOKIE = "rf_surgery_reason";

export async function keepSurgeryReason(surgeryId: number, reason: string) {
  const jar = await cookies();
  const path = `/surgeries/${surgeryId}`;
  if (!reason) {
    jar.delete({ name: REASON_COOKIE, path });
    return;
  }
  jar.set(REASON_COOKIE, encodeURIComponent(reason), {
    path,
    maxAge: 300,
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(),
  });
}

export async function readSurgeryReason(): Promise<string> {
  const raw = (await cookies()).get(REASON_COOKIE)?.value;
  if (!raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return "";
  }
}
