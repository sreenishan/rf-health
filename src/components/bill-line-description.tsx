import type { BillLine } from "@/lib/db";
import type { LineReversal } from "@/lib/billing";
import { cn, fmtDateTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

/**
 * A bill line's description with its reversal marks (GAP-010), the same on
 * every screen that lists the lines of a bill (billing, pre-authorisation,
 * claim): a reversed line is badged Reversed and names the entry that reversed
 * it; a reversal entry is badged Reversal and names the line it reverses, why,
 * who and when. Both stay on the bill. Line numbers are the bill's serials
 * (`serial`), the numbers the printed bill prints against each line. Look the
 * reversals up with `reversalsByLine` from @/lib/billing. A word longer than
 * its column ("Cardiopulmonary" beside a side rail) breaks inside it, so a
 * long description never widens the table: give the column a floor.
 */
export function BillLineDescription({
  line,
  serial,
  reversedBy,
  reverses,
}: {
  line: Pick<BillLine, "description">;
  /** The bill's line numbers by line id, as the printed bill numbers them. */
  serial: Map<number, number>;
  /** The reversal of this line, when it was reversed. */
  reversedBy: LineReversal | undefined;
  /** The reversal this line is the entry of, when it is one. */
  reverses: LineReversal | undefined;
}) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cn("min-w-0 wrap-anywhere", reversedBy && "text-ink-3")}>{line.description}</span>
        {reversedBy && <Badge tone="done">Reversed</Badge>}
        {reverses && <Badge tone="warn">Reversal</Badge>}
      </span>
      {reversedBy && (
        <span className="mt-[2px] block text-[11.5px] leading-[16px] text-ink-3">
          Reversed by line {serial.get(reversedBy.reversalLineId)}
        </span>
      )}
      {reverses && (
        <span data-reversal-detail className="mt-[2px] block text-[11.5px] leading-[16px] text-ink-3">
          Reverses line {serial.get(reverses.lineId)} · {reverses.reason}
          {reverses.note ? ` · ${reverses.note}` : ""} · {reverses.by ?? "unknown"},{" "}
          {fmtDateTime(reverses.reversedAt)}
        </span>
      )}
    </>
  );
}
