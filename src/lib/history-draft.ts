import { cookies } from "next/headers";
import { secureCookies } from "@/lib/deployment";
import { cookieJson } from "@/lib/cookie-json";

/**
 * What was typed on Add Allergy or Add Medication, held for one round trip
 * when the form is refused (a field missing or too long, a medicine already
 * on the current list without "Add it again"), so the form comes back filled
 * in. A cookie rather than a query parameter, as the casualty complaint
 * (@/lib/casualty-draft, D-21): it is clinical free text and must not land in
 * a URL, a server log or the browser history. Scoped to the form's own path,
 * tied to the patient it was typed for, kept five minutes, and dropped when it
 * would be too large for a cookie.
 */
export type HistoryDraftKind = "allergies" | "medications";

const NAME: Record<HistoryDraftKind, string> = { allergies: "rf_allergy_draft", medications: "rf_medication_draft" };
const MAX_CHARS = 3000;

const pathOf = (kind: HistoryDraftKind, patientId: number) => `/patients/${patientId}/${kind}/new`;

export async function keepHistoryDraft(kind: HistoryDraftKind, patientId: number, fields: Record<string, string>) {
  const jar = await cookies();
  const value = encodeURIComponent(JSON.stringify({ p: patientId, f: fields }));
  if (value.length > MAX_CHARS) {
    jar.delete({ name: NAME[kind], path: pathOf(kind, patientId) });
    return;
  }
  jar.set(NAME[kind], value, {
    path: pathOf(kind, patientId),
    maxAge: 300,
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(),
  });
}

export async function clearHistoryDraft(kind: HistoryDraftKind, patientId: number) {
  (await cookies()).delete({ name: NAME[kind], path: pathOf(kind, patientId) });
}

/** The draft typed for this patient on this form, or an empty object. */
export async function readHistoryDraft(kind: HistoryDraftKind, patientId: number): Promise<Record<string, string>> {
  const raw = (await cookies()).get(NAME[kind])?.value;
  if (!raw) return {};
  try {
    const v = JSON.parse(cookieJson(raw)) as { p?: unknown; f?: unknown };
    if (v.p !== patientId || !v.f || typeof v.f !== "object") return {};
    return Object.fromEntries(Object.entries(v.f as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}
