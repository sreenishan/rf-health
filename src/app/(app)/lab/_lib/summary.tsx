import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell, type FigureTone } from "@/components/ui/stat";

/**
 * The laboratory screens' figures on the shared figure card (the OPD Queue's
 * look, #22): one white card of cells with hairline separators, a micro-label,
 * a decorative icon and the count on the shared figure scale (FigureValue,
 * 28px). Replaces the three local `Figure` strips of Pending Samples, Result
 * Entry and Released Reports (WAVE-PLAN section 12). Presentation only: every
 * count is made by the page and passed in unchanged.
 *
 * Counts stay neutral (UI-24: a queue count is not a warning by itself); a tone
 * is given only where the state is the point, and `alert` marks the one figure
 * that is a problem (samples waiting past the chase time) with a thin red rule
 * and a faint tint. The label says it in words either way.
 *
 * Layout (container queries on the card's own width): two cells a row on a
 * phone, every cell in one row from a 560px card (five cells: four, then the
 * fifth across the row, until 960px). A cell left alone on a row spans it, so
 * no empty slot shows the hairline ground.
 *
 * Test hook: each figure's `.microlabel` holds exactly its label, and its cell
 * holds the value (StatCell).
 */
export type LabFigure = {
  label: string;
  value: number;
  icon: LucideIcon;
  tone?: FigureTone;
  alert?: boolean;
};

const GRID: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-2 @min-[560px]:grid-cols-3",
  4: "grid-cols-2 @min-[560px]:grid-cols-4",
  5: "grid-cols-2 @min-[560px]:grid-cols-4 @min-[960px]:grid-cols-5",
};

/** The last cell of an odd count, which would otherwise sit alone beside an empty slot. */
const LAST_SPAN: Record<number, string> = {
  3: "col-span-2 @min-[560px]:col-span-1",
  5: "col-span-2 @min-[560px]:col-span-4 @min-[960px]:col-span-1",
};

const ICON_TONE: Partial<Record<FigureTone, string>> = {
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
};

export function LabSummary({ label, figures }: { label: string; figures: LabFigure[] }) {
  const n = figures.length;
  return (
    <section aria-label={label} className="@container mb-[20px]">
      <Card as="div">
        <ul className={cn("grid gap-px bg-line", GRID[n] ?? GRID[4])}>
          {figures.map((f, i) => {
            const Icon = f.icon;
            const tone = f.tone ?? "default";
            return (
              <StatCell
                key={f.label}
                label={f.label}
                icon={<Icon strokeWidth={2} />}
                iconClassName={ICON_TONE[tone]}
                className={cn(
                  i === n - 1 && LAST_SPAN[n],
                  f.alert && "bg-critical-soft/60 shadow-[inset_3px_0_0_var(--color-critical)]"
                )}
              >
                <FigureValue value={f.value.toLocaleString("en-IN")} tone={tone} className="mt-[6px]" />
              </StatCell>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}
