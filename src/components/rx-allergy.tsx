import { AlertTriangle } from "lucide-react";
import { basisText, matchLine, type AllergyMatch } from "@/lib/allergy-match";
import { cn, fmtDateTime } from "@/lib/utils";
import type { AllergyOverride } from "@/lib/allergy-overrides";

/**
 * The allergy warning's pieces (OD-5, OD-5c), shared by the prescription pad
 * (in the browser, while a drug is chosen), the pad's lines, and the pharmacy
 * counter. No hooks and no server imports, so the pad's client fields and the
 * server screens draw the same words.
 */

/** Each matched allergy, its verification and why it matched. */
export function AllergyMatchList({ matches, className }: { matches: readonly AllergyMatch[]; className?: string }) {
  return (
    <ul className={cn("space-y-[4px]", className)}>
      {matches.map((m) => (
        <li key={m.key} data-allergy-match={m.key} data-match-basis={m.basis.kind} data-match-verification={m.verification}>
          <span className="text-label font-semibold text-critical">{matchLine(m)}</span>
          <span className="block text-caption text-ink-2">Matched: {basisText(m.basis)}</span>
        </li>
      ))}
    </ul>
  );
}

/** The red box at the head of a warning. */
export function AllergyWarningBox({
  title,
  children,
  className,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="alert"
      data-allergy-warning
      className={cn("rounded-control border border-critical-border bg-critical-soft px-[12px] py-[10px]", className)}
    >
      <p className="flex items-center gap-[6px] text-label font-semibold text-critical">
        <AlertTriangle size={14} strokeWidth={2.25} aria-hidden className="shrink-0" />
        {title}
      </p>
      <div className="mt-[6px] space-y-[8px]">{children}</div>
    </div>
  );
}

export type OverrideNote = AllergyOverride;

/** "Prescribed despite the allergy by Dr X · 31 Oct, 10:05: reason" (and the pharmacist's). */
export function overrideWho(o: OverrideNote): string {
  const who = o.byName ?? "a user not recorded";
  return o.byRole === "pharmacy" ? `Stock item chosen despite the allergy by ${who} (pharmacy)` : `Prescribed despite the allergy by ${who}`;
}

/**
 * A prescription line's allergy facts, read-only: the allergies it matches
 * now (evaluated when the screen is drawn, so an allergy recorded after the
 * line was written shows too) and every reason given to override them.
 */
export function RxLineAllergy({
  matches,
  overrides,
  className,
}: {
  matches: readonly AllergyMatch[];
  overrides: readonly OverrideNote[];
  className?: string;
}) {
  if (matches.length === 0 && overrides.length === 0) return null;
  return (
    <div data-rx-allergy className={cn("mt-[6px] space-y-[4px]", className)}>
      {matches.length > 0 && (
        <p className="flex items-start gap-[6px] text-caption font-medium text-critical">
          <AlertTriangle size={12} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0" />
          <span>Allergy: {matches.map(matchLine).join("; ")}</span>
        </p>
      )}
      {overrides.map((o, i) => (
        <p key={i} data-rx-override={o.byRole === "pharmacy" ? "pharmacy" : "doctor"} className="text-caption text-ink-2">
          <span className="font-medium text-ink">{overrideWho(o)}</span>
          <span className="tnum text-ink-3"> · {fmtDateTime(o.at)}</span>: {o.reason}
        </p>
      ))}
    </div>
  );
}
