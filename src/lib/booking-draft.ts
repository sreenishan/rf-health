import { cookies } from "next/headers";

/**
 * The presenting reason typed on the booking form, held for one round trip
 * when a booking is refused (slot taken, missing field) so the form comes back
 * filled in. A cookie rather than a query parameter: it is clinical free text
 * and must not land in a URL, a server log or the browser history.
 */
const REASON_COOKIE = "rf_booking_reason";

export async function keepBookingReason(reason: string) {
  const jar = await cookies();
  if (!reason) {
    jar.delete({ name: REASON_COOKIE, path: "/appointments/new" });
    return;
  }
  jar.set(REASON_COOKIE, encodeURIComponent(reason), {
    path: "/appointments/new",
    maxAge: 300,
    httpOnly: true,
    sameSite: "lax",
  });
}

export async function readBookingReason(): Promise<string> {
  const raw = (await cookies()).get(REASON_COOKIE)?.value;
  if (!raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return "";
  }
}
