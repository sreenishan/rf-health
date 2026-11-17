import { ApptStatus } from "../_components/ui";
import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";

export * from "@/components/scheduling-ui";

/** How much of the day is spoken for. Flat and square-ended, like the ward meter. */
export function FillMeter({ filled, total, className }: { filled: number; total: number; className?: string }) {
  return (
    <Progress
      segments={[{ value: filled, tone: "info", label: "booked" }]}
      total={total}
      label={`${filled} of ${total} slots booked`}
      className={cn("h-1.5 w-24 shrink-0 rounded-[1px]", className)}
    />
  );
}

/** A booked slot's own status: the same pill as the Appointments views (icon and word). */
export function AppointmentBadge({ status }: { status: string }) {
  return <ApptStatus status={status} />;
}
