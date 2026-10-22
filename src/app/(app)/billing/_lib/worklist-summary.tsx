import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell, type FigureTone } from "@/components/ui/stat";

/**
 * The billing desk's figures on the shared figure card (the OPD Queue's look,
 * #22): one white card of cells with hairline separators, each a micro-label, a
 * decorative icon, the number on the shared figure scale (FigureValue, the 22px
 * secondary step, so five rupee amounts fit one row) and one line of support.
 * Used by the Billable Encounters worklist and the Bill History; replaces their
 * use of the billing-local `Figure` strip (WAVE-PLAN section 12).
 *
 * Presentation only: every value arrives made and formatted by the page (counts
 * as they are, amounts through `inr()`), with the tones the page gave it.
 *
 * Layout (container queries on the card's own width): two cells a row on a
 * phone, three from a 560px card, all five in one row from a 960px card; the
 * last cell spans the gap an odd count would leave. Test hook: each figure's
 * `.microlabel` holds exactly its label, and its cell holds the value and the
 * note (StatCell), so a page's text reads "label" then "value".
 */

export type BillingFigure = {
  label: string;
  /** A count, or an amount already formatted with `inr()`. Printed as given. */
  value: React.ReactNode;
  /** Decorative: the label says it in words. */
  icon: LucideIcon;
  /** The figure's colour; only where the state is the point, and the words say it too. */
  tone?: FigureTone;
  /** One line of support under the number. */
  note?: React.ReactNode;
};

/** Columns of the card by how many figures it holds: two a row on a phone, one row from a wide card. */
const GRID: Record<number, string> = {
  4: "grid-cols-2 @min-[720px]:grid-cols-4",
  5: "grid-cols-2 @min-[560px]:grid-cols-3 @min-[960px]:grid-cols-5",
};

/** The last cell of an odd count, which would otherwise sit beside an empty slot. */
const LAST_SPAN: Record<number, string> = {
  5: "col-span-2 @min-[960px]:col-span-1",
};

/** The icon takes the figure's tone; a plain figure keeps the quiet ink. */
const ICON_TONE: Partial<Record<FigureTone, string>> = {
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
};

export function BillingSummary({ label, figures }: { label: string; figures: BillingFigure[] }) {
  const n = figures.length;
  return (
    <section aria-label={label} className="@container mb-[20px]">
      <Card as="div">
        <ul className={cn("grid gap-px bg-line", GRID[n] ?? GRID[5])}>
          {figures.map((f, i) => {
            const Icon = f.icon;
            const tone = f.tone ?? "default";
            return (
              <StatCell
                key={f.label}
                label={f.label}
                icon={<Icon strokeWidth={2} />}
                iconClassName={ICON_TONE[tone]}
                className={i === n - 1 ? LAST_SPAN[n] : undefined}
              >
                <FigureValue value={f.value} size="md" tone={tone} className="mt-[6px]" />
                {f.note && <span className="mt-[2px] text-label text-ink-3">{f.note}</span>}
              </StatCell>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}
