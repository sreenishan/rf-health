import * as React from "react";
import { CheckCircle2 } from "lucide-react";
import { TRIAGE_LEVELS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { TONE_FILL, TONE_TEXT } from "@/components/ui/tone";

/**
 * The casualty intake's own pieces (/emergency/new), on the shared tokens.
 * Server-compatible: no "use client", no hooks.
 */

/** What each acuity commits the department to. Shown on the control itself. */
const ACUITY_NOTE: Record<string, string> = {
  red: "Life-threatening: resuscitation bay, seen without waiting",
  amber: "Urgent: seen ahead of the standard queue",
  green: "Standard: waits for the next free consultant",
};

/** Each acuity card in its tone: a tone edge at rest, the soft ground and a 2px tone edge once chosen. */
const ACUITY_CARD: Record<(typeof TRIAGE_LEVELS)[number]["tone"], string> = {
  critical:
    "border-critical-border hover:bg-critical-soft/60 peer-checked:border-critical peer-checked:bg-critical-soft peer-checked:shadow-[inset_0_0_0_1px_var(--color-critical)]",
  warn: "border-warn-border hover:bg-warn-soft/60 peer-checked:border-warn peer-checked:bg-warn-soft peer-checked:shadow-[inset_0_0_0_1px_var(--color-warn)]",
  ok: "border-ok-border hover:bg-ok-soft/60 peer-checked:border-ok peer-checked:bg-ok-soft peer-checked:shadow-[inset_0_0_0_1px_var(--color-ok)]",
};

/**
 * The acuity as three radio cards, red first: the level in full ("Red:
 * immediate", D-41) in its tone, what it commits the department to, a dot in
 * the tone, and a tick once chosen (so the choice is never shown by colour
 * alone). Nothing is pre-selected unless the page was sent back with a level
 * (`chosen`). Test hooks: `input[name="level"]` inside a `<label>` whose text
 * holds the level's words.
 */
export function AcuityChoice({ chosen }: { chosen: string | undefined }) {
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">Acuity</legend>
      <div className="grid grid-cols-1 gap-[8px] sm:grid-cols-3">
        {TRIAGE_LEVELS.map((l) => {
          const [head, tail] = l.label.split(": ");
          return (
            <label key={l.value} className="group min-w-0">
              <input
                type="radio"
                name="level"
                value={l.value}
                required
                defaultChecked={l.value === chosen}
                className="peer sr-only"
              />
              <span
                className={cn(
                  "flex h-full min-h-[64px] cursor-pointer items-start gap-[10px] rounded-control border bg-surface px-[14px] py-[12px] shadow-card motion-safe:transition-colors",
                  ACUITY_CARD[l.tone],
                  "peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent"
                )}
              >
                <span aria-hidden className={cn("mt-[5px] h-[10px] w-[10px] shrink-0 rounded-full", TONE_FILL[l.tone])} />
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-body font-semibold", TONE_TEXT[l.tone])}>
                    {head}: {tail}
                  </span>
                  <span className="mt-[2px] block text-label text-ink-2">{ACUITY_NOTE[l.value]}</span>
                </span>
                <CheckCircle2
                  size={16}
                  strokeWidth={2}
                  aria-hidden
                  className={cn(
                    "mt-[2px] shrink-0 opacity-0 group-has-[:checked]:opacity-100 motion-safe:transition-opacity",
                    TONE_TEXT[l.tone]
                  )}
                />
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * The last row of the intake: what registering does, in a sentence, and the
 * one primary button (the full width on a phone). On the card surface, so it
 * reads as the form's conclusion rather than another step.
 */
export function ArrivalFooter({ children, action }: { children: React.ReactNode; action: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-[12px] rounded-card border border-line bg-surface px-gutter-sm py-[14px] shadow-card sm:flex-row sm:items-center sm:justify-between sm:px-gutter">
      <div className="min-w-0 text-label text-ink-3">{children}</div>
      <div className="flex shrink-0 flex-col sm:flex-row">{action}</div>
    </div>
  );
}
