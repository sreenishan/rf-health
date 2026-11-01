import { cn } from "@/lib/utils";

/**
 * Pieces of the printed consent forms (OD-3: signed in ink on paper). Server
 * components, on the print sheet's scale (11px and up; tokens elsewhere).
 */

/**
 * A form that is not a valid, accepted consent prints with its status across
 * the sheet (PENDING, DECLINED, REVOKED, SUPERSEDED, EXPIRED), never as a clean
 * copy. Repeated on every printed page.
 */
export function PrintWatermark({ text }: { text: string }) {
  return (
    <div
      data-print-watermark={text}
      className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden print:fixed"
    >
      <span className="-rotate-[28deg] select-none whitespace-nowrap border-4 border-critical/30 px-[16px] py-[6px] text-[36px] font-bold uppercase tracking-[0.06em] text-critical/30">
        {text}
      </span>
    </div>
  );
}

/** A tick box as printed: ticked when recorded, empty for a pen. */
export function PrintTick({ ticked, children }: { ticked: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-[8px] text-[11px] leading-snug">
      <span
        aria-hidden
        className="mt-[1px] flex h-[12px] w-[12px] shrink-0 items-center justify-center border border-ink text-[11px] font-bold leading-none"
      >
        {ticked ? "✓" : ""}
      </span>
      <span>{children}</span>
    </li>
  );
}

/**
 * Lines to sign or write on in ink, each with its caption below, and the value
 * already recorded (a name, a time) printed above the line when there is one.
 */
export function SignatureLines({
  lines,
  cols = 2,
}: {
  lines: { caption: string; recorded?: string | null }[];
  cols?: number;
}) {
  return (
    <div
      className="avoid-break mt-[18px] grid gap-x-[28px] gap-y-[22px]"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {lines.map((l) => (
        <div key={l.caption} data-signature-line={l.caption}>
          <div className={cn("flex h-[28px] items-end pb-[2px] text-[11px] font-medium text-ink")}>{l.recorded ?? ""}</div>
          <div className="border-t border-ink pt-[3px] text-[11px] text-ink-2">{l.caption}</div>
        </div>
      ))}
    </div>
  );
}
