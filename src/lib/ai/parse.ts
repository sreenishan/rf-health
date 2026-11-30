/**
 * Reading a model's answer. Pure. Models (local ones especially) wrap JSON in
 * code fences or add a sentence before it; these helpers find the first JSON
 * value and give up quietly (null) rather than throw.
 */

/** The first JSON object or array in a text, parsed; null when there is none. */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidates = fenced ? [fenced[1], text] : [text];
  for (const c of candidates) {
    const start = c.search(/[[{]/);
    if (start < 0) continue;
    const open = c[start];
    const close = open === "{" ? "}" : "]";
    // Walk to the matching bracket, skipping strings.
    let depth = 0;
    let inString = false;
    for (let i = start; i < c.length; i++) {
      const ch = c[i];
      if (inString) {
        if (ch === "\\") i++;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === open) depth++;
      else if (ch === close && --depth === 0) {
        try {
          return JSON.parse(c.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  return null;
}

/** A plain string from a model's value, trimmed and capped; "" for anything else. */
export function str(value: unknown, max = 8000): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** The model's plain-text answer, tidied: no code fences, no leading "Here is…" line, capped. */
export function plainAnswer(text: string, max = 8000): string {
  let t = text.trim();
  const fenced = /^```[a-z]*\s*([\s\S]*?)```$/i.exec(t);
  if (fenced) t = fenced[1].trim();
  t = t.replace(/^(?:sure[,!.]?\s*)?here(?:'s| is) (?:the |a |your )?[^\n]{0,80}:\s*\n+/i, "");
  return t.slice(0, max).trim();
}

/** Every number written in a text ("120/80" gives 120 and 80; "7.5" gives 7.5), for checking a tidy-up kept them all. */
export function numbersIn(text: string): string[] {
  return (text.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));
}

/** Numbers in `before` that `after` no longer has (a tidy-up must keep every one). */
export function missingNumbers(before: string, after: string): string[] {
  const left = [...numbersIn(after)];
  const missing: string[] = [];
  for (const n of numbersIn(before)) {
    const i = left.indexOf(n);
    if (i >= 0) left.splice(i, 1);
    else missing.push(n);
  }
  return missing;
}

/** Numbers in `after` that were not in `before` (a tidy-up must not add any). */
export function addedNumbers(before: string, after: string): string[] {
  return missingNumbers(after, before);
}
