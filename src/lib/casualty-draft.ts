import { cookies } from "next/headers";
import { secureCookies } from "@/lib/deployment";
import { cookieJson } from "@/lib/cookie-json";

/**
 * The presenting complaint typed on Casualty Arrival, held for one round trip
 * when the arrival is refused (a missing or off-list field, a specialty no
 * longer offered, the patient's record busy) so the form comes back filled in.
 * A cookie rather than a query parameter (HMIS-106; owner decision D-21): it
 * is clinical free text, an assault description on a medico-legal arrival, and
 * must not land in a URL, a server log or the browser history. The same rule
 * as the booking reason (@/lib/booking-draft).
 */
const COMPLAINT_COOKIE = "rf_casualty_complaint";
const INTAKE = "/emergency/new";

export async function keepCasualtyComplaint(complaint: string, patientId = 0) {
  const jar = await cookies();
  if (!complaint) {
    jar.delete({ name: COMPLAINT_COOKIE, path: INTAKE });
    return;
  }
  // Tied to the patient it was typed for, so it never reaches another patient's form.
  jar.set(COMPLAINT_COOKIE, encodeURIComponent(JSON.stringify({ p: patientId, c: complaint })), {
    path: INTAKE,
    maxAge: 300,
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(),
  });
}

export async function readCasualtyComplaint(patientId: number): Promise<string> {
  const raw = (await cookies()).get(COMPLAINT_COOKIE)?.value;
  if (!raw) return "";
  try {
    const v = JSON.parse(cookieJson(raw)) as { p?: unknown; c?: unknown };
    return v.p === patientId && typeof v.c === "string" ? v.c : "";
  } catch {
    return "";
  }
}
