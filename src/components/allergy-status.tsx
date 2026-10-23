import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { hasRecordedAllergy, isNoKnownAllergy } from "@/lib/allergy";
import { TONE_SOFT } from "@/components/ui/tone";
import { cn } from "@/lib/utils";

/**
 * Allergy status, always one of three states (UI-01), so "checked, none
 * known" and "never asked" never look the same:
 *
 *   recorded       the text names an allergy: the red strip, unchanged
 *   none-known     the whole text is a none-phrase (`isNoKnownAllergy`):
 *                  a quiet neutral "Nil known"
 *   not-recorded   blank: amber "Allergies not recorded"
 *
 * The rules stay in @/lib/allergy; this only names the state for display. No
 * hooks and no server imports: the patient banner (server) and the quick view
 * (client) render the same chip.
 */
export type AllergyState = "recorded" | "none-known" | "not-recorded";

export function allergyState(text: string | null | undefined): AllergyState {
  if (hasRecordedAllergy(text)) return "recorded";
  return isNoKnownAllergy(text) ? "none-known" : "not-recorded";
}

/** The words every screen and print uses for the two quiet states. */
export const NIL_KNOWN = "Nil known";
export const NOT_RECORDED = "Allergies not recorded";

/**
 * The chip shape the banner and the quick view share: 12px type on a 20px line, the chip radius, and the
 * status tones' soft ground, hairline and text (ui/tone, the one set every status surface uses).
 */
const CHIP = "inline-flex items-center gap-[5px] rounded-chip border px-[7px] text-caption leading-[20px]";

/**
 * The banner chip for the two states that have no red strip. Renders nothing
 * for a recorded allergy (the strip carries it). `updateHref`, given only to a
 * role that may edit the patient, adds an "Update" link on "not recorded".
 * "Nil known" needs a visible "Allergies" label beside it (the caller's);
 * "Allergies not recorded" names itself.
 */
export function AllergyChip({
  allergies,
  updateHref,
  className,
}: {
  allergies: string | null | undefined;
  updateHref?: string;
  className?: string;
}) {
  const state = allergyState(allergies);
  if (state === "recorded") return null;
  if (state === "none-known") {
    return (
      <span
        data-allergy-status="none-known"
        title={allergies?.trim() || undefined}
        className={cn(CHIP, TONE_SOFT.neutral, "font-medium", className)}
      >
        {NIL_KNOWN}
      </span>
    );
  }
  return (
    <span
      data-allergy-status="not-recorded"
      className={cn(CHIP, TONE_SOFT.warn, "font-semibold", className)}
    >
      <AlertTriangle size={13} strokeWidth={2} aria-hidden className="shrink-0" />
      {NOT_RECORDED}
      {updateHref && (
        <>
          <span aria-hidden>·</span>
          <Link href={updateHref} className="underline underline-offset-2 hover:text-ink">
            Update
          </Link>
        </>
      )}
    </span>
  );
}

/**
 * The allergy line on a printed document (prescription, discharge summary), in
 * the same three states: "KNOWN ALLERGIES: Penicillin" in red, or "Known
 * allergies: Nil known" / "Known allergies: Not recorded" plainly. Always
 * printed, so a blank field reads as not asked rather than as none.
 */
export function AllergyPrintLine({ allergies }: { allergies: string | null | undefined }) {
  const text = allergies?.trim() ?? "";
  const state = allergyState(text);
  if (state === "recorded") {
    return (
      <p
        data-allergy="recorded"
        className="avoid-break mt-2.5 border border-critical-border bg-critical-soft px-2 py-1 text-[11px] font-semibold text-critical"
      >
        KNOWN ALLERGIES: {text}
      </p>
    );
  }
  return (
    <p data-allergy={state} className="avoid-break mt-2.5 text-[10px] text-ink-2">
      <span className="uppercase tracking-wide text-ink-3">Known allergies: </span>
      {state === "none-known" ? NIL_KNOWN : <span className="font-semibold">Not recorded</span>}
    </p>
  );
}

/**
 * The blood group as a neutral bold chip: red is kept for allergies and critical values. The same 12px on a
 * 20px line and chip radius as the allergy chips beside it, tabular so "AB+" and "O-" line up in a column.
 */
export function BloodGroupChip({ group }: { group: string }) {
  return (
    <span
      data-blood-group
      className="inline-flex items-center rounded-chip border border-line-2 bg-surface-3 px-[6px] text-caption font-semibold leading-[20px] text-ink tnum"
    >
      {group}
    </span>
  );
}
