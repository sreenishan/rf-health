import { BedDouble } from "lucide-react";
import Link from "next/link";
import { fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/panel";

/**
 * The OPD Queue's heading: title, the day and how many visits are on it, and
 * the way to the doctor's inpatients. Presentation only: the page counts the
 * visits and passes them in.
 */
export function QueueHeading({
  day,
  bookedToday,
  carried,
}: {
  /** Midnight of today, as the page computed it. */
  day: Date;
  /** Visits on the queue that started today. */
  bookedToday: number;
  /** Casualty arrivals from an earlier day still on the queue. */
  carried: number;
}) {
  return (
    <PageHeader
      title="OPD Queue"
      subtitle={`${fmtDate(day)} · ${bookedToday} booked today${
        carried === 0
          ? ""
          : carried === 1
            ? " · 1 casualty arrival from an earlier day"
            : ` · ${carried} casualty arrivals from earlier days`
      }`}
      actions={
        <Link
          href="/doctor/inpatients"
          className={buttonVariants({ variant: "secondary", size: "md" })}
        >
          <BedDouble size={14} />
          My Inpatients
        </Link>
      }
    />
  );
}
