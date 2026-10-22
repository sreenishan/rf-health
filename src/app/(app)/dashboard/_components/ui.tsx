import * as React from "react";
import { EmptyState } from "@/components/ui/empty-state";

/**
 * The dashboard's primitives (#20), promoted to src/components/ui in Wave 1 (owner decision, 22 Oct 2026).
 * This file keeps the names the dashboard panels import; every look lives in the shared files.
 * Named re-exports only (tests/support/form-scan.ts follows named re-exports, not `export *`).
 */

export { TONE_FILL, TONE_SOFT, TONE_TEXT, type StatusTone as DashTone } from "@/components/ui/tone";
export {
  Card as DashCard,
  CardGrid,
  CardHeader,
  CardLink as PanelLink,
  CardTitle as SectionTitle,
  SectionHeader,
  TextLink,
} from "@/components/ui/card";
export { StatValue, Trend } from "@/components/ui/stat";
export { CountBadge, StatusPill } from "@/components/ui/badge";
export { Progress, type ProgressSegment } from "@/components/ui/progress";
export { SegmentedNav } from "@/components/ui/segmented-nav";
export { Skeleton } from "@/components/ui/skeleton";

/** A compact empty state inside a card (EmptyState, compact variant). */
export function DashEmpty(props: {
  icon?: React.ReactNode;
  title: string;
  message?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return <EmptyState variant="compact" {...props} />;
}

/** What a block says when it has nothing to list, with the next step beside it (EmptyState, line variant). */
export function QuietLine({
  children,
  action,
  className,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return <EmptyState variant="line" title={children} action={action} className={className} />;
}
