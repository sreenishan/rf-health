import { cookies } from "next/headers";
import { secureCookies } from "@/lib/deployment";
import { cookieJson } from "@/lib/cookie-json";

/**
 * The prescription pad's fields, held for one round trip when the allergy
 * warning refuses a line (OD-5), so the pad comes back with the drug chosen
 * and the warning showing, with or without script in the browser. A cookie, as
 * @/lib/history-draft: a drug written as free text is clinical text and must
 * not land in a URL. Scoped to the pad's own page, tied to the encounter, kept
 * five minutes, cleared when a line is added. The override reason is never
 * kept: it is given again against the warning as it now stands.
 */
export type RxDraft = {
  drugId: string;
  drugName: string;
  dose: string;
  frequency: string;
  duration: string;
  quantity: string;
  /** Changes on every refusal, so the pad's form is drawn afresh with the draft. */
  n: string;
};

const NAME = "rf_rx_draft";
const MAX_CHARS = 2000;
const FIELDS = ["drugId", "drugName", "dose", "frequency", "duration", "quantity", "n"] as const;

/** The page a pad's returnTo names, without its query: the cookie's path. */
function pathOf(returnTo: string): string {
  const path = returnTo.split(/[?#]/)[0] || "/";
  return path;
}

export async function keepRxDraft(returnTo: string, encounterId: number, draft: Omit<RxDraft, "n">): Promise<void> {
  const jar = await cookies();
  const value = encodeURIComponent(JSON.stringify({ e: encounterId, f: { ...draft, n: String(Date.now()) } }));
  if (value.length > MAX_CHARS) {
    jar.delete({ name: NAME, path: pathOf(returnTo) });
    return;
  }
  jar.set(NAME, value, { path: pathOf(returnTo), maxAge: 300, httpOnly: true, sameSite: "lax", secure: secureCookies() });
}

export async function clearRxDraft(returnTo: string): Promise<void> {
  const jar = await cookies();
  if (jar.get(NAME)) jar.delete({ name: NAME, path: pathOf(returnTo) });
}

/** The draft kept for this encounter's pad, or null. */
export async function readRxDraft(encounterId: number): Promise<RxDraft | null> {
  const raw = (await cookies()).get(NAME)?.value;
  if (!raw) return null;
  try {
    const v = JSON.parse(cookieJson(raw)) as { e?: unknown; f?: Record<string, unknown> };
    if (v.e !== encounterId || !v.f || typeof v.f !== "object") return null;
    const f = v.f;
    if (!FIELDS.every((k) => typeof f[k] === "string")) return null;
    return Object.fromEntries(FIELDS.map((k) => [k, f[k] as string])) as RxDraft;
  } catch {
    return null;
  }
}
