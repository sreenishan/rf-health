import type { RawIcdSuggestion } from "@/lib/ai/prompts";

/**
 * The ICD-10 helper is constrained to the hospital's own master (`icd_code`).
 * Pure. The server (1) searches the master for the diagnosis words and offers
 * only those codes to the model, then (2) keeps only the suggestions whose
 * code is in the master (`constrainIcdSuggestions`): a code the model made up,
 * or one the hospital does not use, is dropped and reported as rejected. The
 * coder still ticks and saves the codes on the coding form.
 */

export type MasterCode = { id: number; code: string; title: string; chapter?: string };
export type IcdSuggestion = { id: number; code: string; title: string; type: "primary" | "secondary"; reason: string };

/** A code as the master writes it: upper case, no spaces, a single dot. */
export function normaliseIcdCode(code: string): string {
  return code.toUpperCase().replace(/\s+/g, "").replace(/\.+/g, ".").replace(/\.$/, "");
}

const STOP = new Set([
  "with", "without", "and", "the", "for", "from", "due", "acute", "chronic", "left", "right", "known", "case", "history",
  "patient", "since", "days", "weeks", "months", "years", "under", "evaluation", "suspected", "probable", "rule", "out",
  "not", "recorded", "other", "unspecified", "type", "stage", "grade", "mild", "moderate", "severe", "this", "that",
]);

/**
 * The words to search the master's titles for: lower case, four letters or
 * more, not a stop word, at most `max`, longest first (the most specific).
 * Codes written in the text (E11.9) are returned separately.
 */
export function icdSearchTerms(text: string, max = 8): { words: string[]; codes: string[] } {
  const codes = [...new Set((text.match(/\b[A-Z]\d{2}(?:\.\d{1,4})?\b/gi) ?? []).map(normaliseIcdCode))];
  const words = [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter((w) => w.length >= 4 && !STOP.has(w))
    ),
  ]
    .sort((a, b) => b.length - a.length)
    .slice(0, max);
  return { words, codes };
}

/**
 * The suggestions whose code is in the master, in the model's order, each
 * once, at most `max`, with the master's own title. A suggestion not in the
 * master is rejected; when the master holds its three-character category
 * (E11 for E11.9), that category is offered instead and says so.
 * At most one primary: the first; any later "primary" becomes secondary.
 */
export function constrainIcdSuggestions(
  raw: readonly RawIcdSuggestion[],
  master: readonly MasterCode[],
  max = 6
): { accepted: IcdSuggestion[]; rejected: string[] } {
  const byCode = new Map(master.map((m) => [normaliseIcdCode(m.code), m]));
  const accepted: IcdSuggestion[] = [];
  const rejected: string[] = [];
  const seen = new Set<number>();
  let primaryTaken = false;
  for (const s of raw) {
    const code = normaliseIcdCode(s.code);
    let hit = byCode.get(code);
    let reason = s.reason;
    if (!hit && code.includes(".")) {
      const parent = byCode.get(code.split(".")[0]);
      if (parent) {
        hit = parent;
        reason = `${reason ? reason + " " : ""}(${code} is not in the master; its category ${parent.code} is.)`.trim();
      }
    }
    if (!hit) {
      rejected.push(code);
      continue;
    }
    if (seen.has(hit.id) || accepted.length >= max) continue;
    seen.add(hit.id);
    const type = s.type === "primary" && !primaryTaken ? "primary" : "secondary";
    if (type === "primary") primaryTaken = true;
    accepted.push({ id: hit.id, code: hit.code, title: hit.title, type, reason });
  }
  return { accepted, rejected: [...new Set(rejected)] };
}

/**
 * The coding screen's address with these codes ticked (its own carry
 * parameters, `primary` and `secondary`, as a new search keeps them): the
 * coder lands on the form with the suggestion chosen, and still saves it.
 */
export function codingHrefWith(
  base: string,
  current: { primary: number | null; secondaries: readonly number[] },
  pick: { id: number; as: "primary" | "secondary" }
): string {
  const primary = pick.as === "primary" ? pick.id : current.primary;
  const secondaries = [...new Set([...current.secondaries, ...(pick.as === "secondary" ? [pick.id] : [])])].filter((id) => id !== primary);
  const qs = new URLSearchParams();
  if (primary) qs.set("primary", String(primary));
  for (const id of secondaries) qs.append("secondary", String(id));
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}
