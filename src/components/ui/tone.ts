/**
 * Status tones: the one set of classes every status surface uses (Badge, StatusPill, CountBadge, Progress,
 * legends, the appointment and queue views). Colour is never the only signal: whatever wears a tone also
 * carries a word, and an icon, dot or shape where it is scanned. Promoted from the dashboard (#20) in Wave 1;
 * values unchanged.
 */
export type StatusTone = "neutral" | "info" | "ok" | "warn" | "critical" | "done" | "clean";

/** Text in the tone's colour. */
export const TONE_TEXT: Record<StatusTone, string> = {
  neutral: "text-ink-2",
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
  done: "text-done",
  clean: "text-clean",
};

/** Soft ground, hairline border and text, for pills, chips and icon tiles. */
export const TONE_SOFT: Record<StatusTone, string> = {
  neutral: "border-line bg-surface-3 text-ink-2",
  info: "border-info-border bg-info-soft text-info",
  ok: "border-ok-border bg-ok-soft text-ok",
  warn: "border-warn-border bg-warn-soft text-warn",
  critical: "border-critical-border bg-critical-soft text-critical",
  done: "border-done-border bg-done-soft text-done",
  clean: "border-clean-border bg-clean-soft text-clean",
};

/** Solid fill, for dots and bar segments. */
export const TONE_FILL: Record<StatusTone, string> = {
  neutral: "bg-ink-3",
  info: "bg-info",
  ok: "bg-ok",
  warn: "bg-warn",
  critical: "bg-critical",
  done: "bg-done",
  clean: "bg-clean",
};
