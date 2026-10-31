import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { hasRecordedAllergy, isNoKnownAllergy } from "@/lib/allergy";
import { bannerLine, verificationTone, type AllergySummary, type BannerAllergy, type LegacyAllergy } from "@/lib/allergy-list";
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
 * The verification words of one allergy as a small chip: green "Verified by
 * Dr X", amber for every "not verified" (never green), grey "Refuted by".
 * The words, not the colour alone, carry the state.
 */
export function VerificationChip({
  verification,
  label,
  className,
}: {
  verification: BannerAllergy["verification"];
  label: string;
  className?: string;
}) {
  return (
    <span
      data-allergy-verification={verification}
      className={cn(
        "inline-flex items-center rounded-chip border px-[6px] text-caption font-medium normal-case leading-[18px] tracking-normal",
        TONE_SOFT[verificationTone(verification)],
        className
      )}
    >
      {label}
    </span>
  );
}

/** The registration text exactly as recorded, then its label (OD-8). */
function LegacyAllergyText({ legacy }: { legacy: LegacyAllergy }) {
  return (
    <span data-allergy-legacy className="inline-flex min-w-0 flex-wrap items-center gap-x-[6px] gap-y-[2px]">
      <span className="min-w-0 break-words">{legacy.text}</span>
      <VerificationChip verification="unverified" label={legacy.label} />
    </span>
  );
}

/**
 * The allergies inside a red strip (the patient banner, the quick view, the
 * record's Clinical Flags; consents plan B6): each structured allergy on the
 * banner with its reaction and severity and its verification chip, then the
 * registration text with its own label. They wrap; a semicolon separates
 * them for a reader.
 */
export function AllergyItems({ summary }: { summary: Pick<AllergySummary, "items" | "legacy"> }) {
  const parts: React.ReactNode[] = summary.items.map((a) => (
    <span key={a.id} data-allergy-item={a.id} className="inline-flex min-w-0 flex-wrap items-center gap-x-[6px] gap-y-[2px]">
      <span className="min-w-0 break-words">
        <span className="font-semibold">{a.substance}</span>
        {a.detail && <span className="font-normal"> ({a.detail})</span>}
      </span>
      <VerificationChip verification={a.verification} label={a.label} />
    </span>
  ));
  if (summary.legacy) parts.push(<LegacyAllergyText key="legacy" legacy={summary.legacy} />);
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-[10px] gap-y-[4px]">
      {parts.map((part, i) => (
        <span key={i} className="inline-flex min-w-0 items-center">
          {part}
          {i < parts.length - 1 && <span aria-hidden>;</span>}
        </span>
      ))}
    </span>
  );
}

/**
 * The allergy line on a printed document (prescription, discharge summary), in
 * the same three states: "KNOWN ALLERGIES: Penicillin" in red, or "Known
 * allergies: Nil known" / "Known allergies: Not recorded" plainly. Always
 * printed, so a blank field reads as not asked rather than as none.
 *
 * With the structured list (`summary`; consents plan Phase 5, B6): each
 * allergy on the banner with its verification words ("Verified by Dr X",
 * "Patient-reported – not verified"), and the registration text on a line of
 * its own labelled "Recorded at registration – not verified". The
 * registration text alone prints its line exactly as before, the label under
 * it in the same red box.
 */
export function AllergyPrintLine({ allergies, summary }: { allergies: string | null | undefined; summary?: AllergySummary }) {
  const text = allergies?.trim() ?? "";
  const state = summary ? summary.state : allergyState(text);
  if (state === "recorded" && summary) {
    const { items, legacy } = summary;
    return (
      <div
        data-allergy-print
        className="avoid-break mt-2.5 border border-critical-border bg-critical-soft px-2 py-1 text-[11px] font-semibold text-critical"
      >
        {items.length > 0 ? (
          <>
            <p data-allergy="recorded">KNOWN ALLERGIES: {items.map(bannerLine).join("; ")}</p>
            {legacy && (
              <p data-allergy-legacy className="mt-0.5 font-medium">
                {legacy.label}: {legacy.text}
              </p>
            )}
          </>
        ) : (
          legacy && (
            <>
              <p data-allergy="recorded">KNOWN ALLERGIES: {legacy.text}</p>
              <p data-allergy-legacy-label className="mt-0.5 text-[10px] font-medium">
                {legacy.label}
              </p>
            </>
          )
        )}
      </div>
    );
  }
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
