import { FilePen } from "lucide-react";
import { cn, fmtDateTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

/**
 * How a corrected result reads wherever it is shown (GAP-008): a lab value
 * amended after release says "Amended" and shows the value first released
 * beneath the value in force; a radiology report's addenda sit beneath the
 * original, each with its reason, who signed it and when. The value in force
 * and the original text are never hidden or replaced.
 */

/** "Amended" beside a lab value or order amended after release. */
export function AmendedBadge({ className }: { className?: string }) {
  return (
    <Badge tone="warn" className={className}>
      Amended
    </Badge>
  );
}

/**
 * The value first released, beneath the value in force. `wrap`: a text or
 * choice value (a culture's organism, a sensitivity line) wraps inside its
 * cell; a number with its unit stays on one line. Only a numeric analyte
 * stores a unit, so call sites pass `wrap={!unit}`.
 */
export function OriginalValue({
  original,
  unit,
  wrap,
  print = false,
}: {
  original: string | null;
  unit?: string | null;
  wrap: boolean;
  print?: boolean;
}) {
  return (
    <span
      data-original-value
      className={cn(
        "block font-normal",
        wrap ? "whitespace-normal break-words" : "whitespace-nowrap",
        print ? "text-[9px] leading-tight text-ink-2" : "text-[11.5px] leading-snug text-ink-3"
      )}
    >
      Original: {original === null ? "not reported" : `${original}${unit ? ` ${unit}` : ""}`}
    </span>
  );
}

/** An addendum as every view shows it. */
export type AddendumShown = {
  id: number;
  reason: string;
  text: string;
  signedAt: Date;
  signer: { name: string; qualification?: string | null; regNo?: string | null } | null;
};

/**
 * The addenda beneath a signed radiology report, oldest first: numbered, each
 * with its reason, text, signer and time. `compact` for a table cell or the
 * order pad; `print` for the printed report.
 */
export function AddendaList({
  addenda,
  variant = "screen",
}: {
  addenda: AddendumShown[];
  variant?: "screen" | "compact" | "print";
}) {
  if (addenda.length === 0) return null;
  // Newest first (owner, 30 Nov 2026); each keeps its own number, so the latest reads "Addendum N".

  if (variant === "print") {
    return (
      <section data-addenda className="mt-4">
        {[...addenda].reverse().map((a, i) => (
          <div key={a.id} data-addendum className="avoid-break mt-3 border-t-2 border-ink pt-2">
            <h3 className="doc-section-title mb-1 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
              Addendum {addenda.length - i} · {fmtDateTime(a.signedAt)}
            </h3>
            <p className="text-[10px] text-ink-2">Reason: {a.reason}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-ink">{a.text}</p>
            <p className="mt-1.5 text-[10px] leading-snug text-ink-2">
              Signed by {a.signer ? signerLine(a.signer) : "the reporting radiologist"} on {fmtDateTime(a.signedAt)}
            </p>
          </div>
        ))}
      </section>
    );
  }

  const compact = variant === "compact";
  return (
    <ol data-addenda className={cn("space-y-[6px]", compact ? "mt-[6px]" : "mt-[2px]")}>
      {[...addenda].reverse().map((a, i) => (
        <li
          key={a.id}
          data-addendum
          className={cn(
            "rounded-[8px] border border-done-border bg-white",
            compact ? "px-[10px] py-[6px]" : "px-[12px] py-[10px]"
          )}
        >
          <p
            className={cn(
              "flex items-center gap-[6px] font-semibold uppercase tracking-[0.06em] text-done",
              compact ? "text-[10.5px]" : "text-[11.5px]"
            )}
          >
            <FilePen size={compact ? 11 : 13} strokeWidth={2} />
            Addendum {addenda.length - i}
          </p>
          <p className={cn("mt-[2px] text-ink-3", compact ? "text-[11.5px]" : "text-[12px]")}>Reason: {a.reason}</p>
          <p
            className={cn(
              "mt-[4px] whitespace-pre-wrap break-words text-ink",
              compact ? "text-[12px] leading-snug" : "text-[13px] leading-[19px]"
            )}
          >
            {a.text}
          </p>
          <p className={cn("mt-[4px] text-ink-3", compact ? "text-[11px]" : "text-[12px]")}>
            Signed by {a.signer?.name ?? "the reporting radiologist"} · {fmtDateTime(a.signedAt)}
          </p>
        </li>
      ))}
    </ol>
  );
}

function signerLine(s: NonNullable<AddendumShown["signer"]>): string {
  return [s.name, s.qualification, s.regNo ? `Reg. No. ${s.regNo}` : null].filter(Boolean).join(", ");
}
