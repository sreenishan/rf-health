import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell, type FigureSize, type FigureTone } from "@/components/ui/stat";

/**
 * A worklist's summary figures on one card: the OPD Queue's look (#22), as the
 * Bed Board and Admission Requests have it. One white card of cells with
 * hairline separators, each a micro-label, a decorative icon at its corner,
 * the number on the shared figure scale and one line of support under it.
 * Replaces the local `Figure` strips of the laboratory, radiology and pharmacy
 * screens (WAVE-PLAN section 12) with one component, so the wave's figure
 * cards cannot drift apart. Presentation only: every number is made by the
 * page and passed in unchanged.
 *
 * - Numbers print with Indian digit grouping; an amount arrives formatted.
 * - A tone only where the state is the point (UI-24: a queue count is not a
 *   warning by itself); the words say it too. A critical figure (the one that
 *   is a problem: samples waiting past the chase time, lines the shelf cannot
 *   cover) also carries a thin red rule and a faint tint.
 * - Size: the headline step (FigureValue lg, 28px) by default. The pharmacy
 *   passes `size="md"` (22px), because six figures, rupee amounts among them,
 *   share one row there.
 * - Layout (container queries on the card's own width, the OPD Queue's 560px
 *   step): two cells a row on a phone, then the counts below in one row, or
 *   in two balanced rows for five and six. A cell left alone on a row spans
 *   it, so no empty slot shows the hairline ground.
 *
 * Test hook: the section is a region named by `label`; each figure's
 * `.microlabel` holds exactly its label, and its cell holds the value and the
 * note (StatCell).
 */
export type FigureCardItem = {
  label: string;
  /** A count (printed with Indian digit grouping) or an already formatted amount. */
  value?: number | string;
  /** Decorative: the label says it in words. */
  icon: LucideIcon;
  /** The figure's colour; only where the state is the point, and the words say it too. */
  tone?: FigureTone;
  /** One line of support under the number. */
  note?: React.ReactNode;
  /** In place of the number: a breakdown (Reported Studies' counts by modality). */
  content?: React.ReactNode;
};

/** Columns by how many figures the card holds. */
const GRID: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-2 @min-[560px]:grid-cols-3",
  4: "grid-cols-2 @min-[560px]:grid-cols-4",
  5: "grid-cols-2 @min-[560px]:grid-cols-3 @min-[960px]:grid-cols-5",
  6: "grid-cols-2 @min-[560px]:grid-cols-3 @min-[1024px]:grid-cols-6",
};

/** The last cell of an odd count, which would otherwise sit beside an empty slot. */
const LAST_SPAN: Record<number, string> = {
  3: "col-span-2 @min-[560px]:col-span-1",
  5: "col-span-2 @min-[960px]:col-span-1",
};

/** The icon takes the figure's tone; a plain figure keeps the quiet ink. */
const ICON_TONE: Partial<Record<FigureTone, string>> = {
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
};

/** A critical figure: the list's critical row treatment (a red rule at the start, a faint tint). */
const CRITICAL_CELL = "bg-critical-soft/60 shadow-[inset_3px_0_0_var(--color-critical)]";

export function FigureCard({
  label,
  figures,
  size = "lg",
}: {
  /** The region's name, e.g. "Bench summary". */
  label: string;
  figures: FigureCardItem[];
  size?: FigureSize;
}) {
  const n = figures.length;
  // Six in a row leave a label about 17 capitals: when one is longer it wraps,
  // so every label of that row keeps two lines and the numbers stay level.
  const twoLineLabels = n === 6 && figures.some((f) => f.label.length > 16);
  // In a narrow card (a tablet, a laptop with the rail kept open, a phone's pairs) a label of more than about 14
  // capitals may wrap in any strip, so there too every label keeps two lines and the numbers stay level.
  const narrowTwoLines = figures.some((f) => f.label.length > 14);
  return (
    <section aria-label={label} className="@container mb-[20px]">
      <Card as="div">
        <ul className={cn("grid gap-px bg-line", GRID[n] ?? GRID[6])}>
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
                  tone === "critical" && CRITICAL_CELL,
                  twoLineLabels && "@min-[1024px]:[&>.microlabel]:min-h-[32px]",
                  narrowTwoLines && "@max-[760px]:[&>.microlabel]:min-h-[32px]"
                )}
              >
                {f.content ?? (
                  <FigureValue
                    value={typeof f.value === "number" ? f.value.toLocaleString("en-IN") : f.value}
                    size={size}
                    tone={tone}
                    className="mt-[6px]"
                  />
                )}
                {f.note && <span className="mt-[2px] text-label text-ink-3">{f.note}</span>}
              </StatCell>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}
