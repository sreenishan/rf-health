import { cookies } from "next/headers";
import { secureCookies } from "@/lib/deployment";

/**
 * The presenting reason typed on the booking form, held for one round trip
 * when a booking is refused (slot taken, missing field) so the form comes back
 * filled in. A cookie rather than a query parameter: it is clinical free text
 * and must not land in a URL, a server log or the browser history.
 */
const REASON_COOKIE = "rf_booking_reason";

export async function keepBookingReason(reason: string, patientId = 0) {
  const jar = await cookies();
  if (!reason) {
    jar.delete({ name: REASON_COOKIE, path: "/appointments/new" });
    return;
  }
  // Tied to the patient it was typed for, so it never reaches another patient's form.
  jar.set(REASON_COOKIE, encodeURIComponent(JSON.stringify({ p: patientId, r: reason })), {
    path: "/appointments/new",
    maxAge: 300,
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(),
  });
}

export async function readBookingReason(patientId: number): Promise<string> {
  const raw = (await cookies()).get(REASON_COOKIE)?.value;
  if (!raw) return "";
  try {
    const v = JSON.parse(decodeURIComponent(raw)) as { p?: unknown; r?: unknown };
    return v.p === patientId && typeof v.r === "string" ? v.r : "";
  } catch {
    return "";
  }
}
