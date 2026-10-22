import { StatStrip } from "@/components/ui/panel";
import { acuityLabel, cueTime } from "@/lib/casualty";
import { Figure } from "../_lib/clinical-ui";

/** The patient "Next up" names, as the page picked it (nextToCallIn). */
export type NextUp = {
  name: string;
  level: string | null;
  department: string;
  startedAt: Date;
};

/**
 * The queue's figures: Booked today, Ready to see, Awaiting vitals, Seen and
 * Next up. Presentation only: every number is counted by the page and passed
 * in unchanged.
 *
 * Test hook: each figure keeps a `.microlabel` element holding exactly its
 * label ("Next up", ...), whose parent element also holds the value and the
 * hint (tests/casualty-acuity.spec.ts `figure()`).
 */
export function QueueSummary({
  bookedToday,
  readyToSee,
  awaitingVitals,
  seen,
  next,
  now,
}: {
  bookedToday: number;
  readyToSee: number;
  awaitingVitals: number;
  seen: number;
  next: NextUp | undefined;
  now: Date;
}) {
  return (
    <StatStrip>
      <Figure label="Booked today" value={bookedToday} />
      <Figure
        label="Ready to see"
        value={readyToSee}
        tone={readyToSee > 0 ? "info" : "default"}
        hint="vitals on file"
      />
      <Figure label="Awaiting vitals" value={awaitingVitals} hint="with nursing" />
      <Figure label="Seen" value={seen} tone={seen > 0 ? "ok" : "default"} hint="consulted" />
      {next && (
        <Figure
          label="Next up"
          value={cueTime(next.startedAt, now)}
          tone={next.level === "red" ? "critical" : next.level === "amber" ? "warn" : "default"}
          hint={`${next.name} · ${next.level !== null ? acuityLabel(next.level) : next.department}`}
        />
      )}
    </StatStrip>
  );
}
