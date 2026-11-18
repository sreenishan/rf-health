import Link from "next/link";
import { Siren } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/panel";
import { canAccess, landingFor, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { closuresFor, closuresOffered } from "@/lib/visit-closure";
import { recordedOnVisits } from "@/lib/visit-records";
import { casualtyBoard } from "./_lib/board";
import { HeadingFacts, dayFact } from "@/components/heading-facts";
import { BoardSummary, BoardTable, RedWaitingAlert } from "./_components/board-ui";

export const dynamic = "force-dynamic";

/**
 * The casualty board (§5.3). Today's arrivals, ordered by acuity before arrival
 * time — red before amber before green, whoever walked in first. That ordering
 * is the entire point of the board: the queue a triage nurse works is not the
 * queue the door produced.
 *
 * Arrivals from an earlier day stay on the board until a doctor has seen them
 * (HMIS-005), with their date beside the arrival time and their real wait.
 * Doctors read the board (HMIS-004); registering an arrival stays with the
 * front desk and the nurses, so only they are offered it.
 *
 * A red case that is still waiting is the one thing on this screen that must
 * never be missed, so it is marked four ways at once — the banner above the
 * board, the row's own ground, a solid rail down its left edge, and the waiting
 * time set in the critical tone. No motion is used to say it; a board that
 * blinks is a board people learn to ignore.
 *
 * Every acuity is named in full ("Red: immediate", "Amber: urgent", "Green:
 * standard"), and an arrival still to be seen says "Waiting" beside its wait
 * (D-41): never colour alone.
 *
 * An arrival who left unseen, or one registered in error, is closed from its
 * row ("Close visit", for the roles @/lib/visit-closure allows) and leaves the
 * board, its counts and the red alert.
 *
 * Layout (the OPD Queue's language, #22): the heading with its facts, the red
 * alert, the summary card, then the board card (./_components/board-ui.tsx).
 */

export default async function CasualtyPage({
  searchParams,
}: {
  searchParams: Promise<{ arrived?: string }>;
}) {
  const user = await requirePageAccess();
  await ensureSeeded();
  const { arrived } = await searchParams;
  const justArrivedId = Number(arrived);

  const now = new Date();
  const board = await casualtyBoard(now);
  const carried = board.filter((r) => r.carriedOver).length;
  const arrivedToday = board.length - carried;

  const counts = new Map<string, number>();
  for (const r of board) counts.set(r.level, (counts.get(r.level) ?? 0) + 1);

  const waiting = board.filter((r) => r.waiting);
  const redWaiting = waiting.filter((r) => r.level === "red");
  const longestRed = redWaiting.reduce((m, r) => Math.max(m, r.minutes), 0);

  // Close visit, per row: only the closures this role may record on that visit as it stands.
  const closes = closuresFor(user.role).length > 0;
  const recorded = closes ? await recordedOnVisits(board.map((r) => r.encounterId)) : new Map();
  const offeredFor = (r: (typeof board)[number]) =>
    closes
      ? closuresOffered(user.role, {
          type: r.encounterType,
          status: r.encounterStatus,
          recorded: recorded.get(r.encounterId) ?? [],
        })
      : [];

  const canRegister =
    canAct(user.role, "registerCasualtyArrival") && canAccess(user.role, "/emergency/new");
  const registerAction = canRegister ? (
    <Link href="/emergency/new" className={cn(buttonVariants({ size: "md" }), "w-full sm:w-auto")}>
      <Siren size={15} strokeWidth={2} aria-hidden />
      Register Arrival
    </Link>
  ) : undefined;

  return (
    <>
      <PageHeader
        title="Casualty"
        subtitle={
          <HeadingFacts
            facts={[
              "Emergency department",
              dayFact(fmtDate(now)),
              `${arrivedToday} arrivals today`,
              ...(carried === 0
                ? []
                : [
                    carried === 1
                      ? "1 from an earlier day still to be seen"
                      : `${carried} from earlier days still to be seen`,
                  ]),
            ]}
          />
        }
        actions={registerAction}
      />

      {redWaiting.length > 0 && <RedWaitingAlert count={redWaiting.length} longest={longestRed} />}

      <BoardSummary
        arrivedToday={arrivedToday}
        carried={carried}
        counts={counts}
        awaitingDoctor={waiting.length}
      />

      <BoardTable
        rows={board}
        title={carried > 0 ? "Today's Arrivals and Earlier Days Not Yet Seen" : "Today's Arrivals"}
        waiting={waiting.length}
        justArrivedId={justArrivedId}
        offeredFor={offeredFor}
        medicines={canAccess(user.role, "/medicine-requests")}
        empty={{
          message: canRegister
            ? "Nobody has come through the emergency door since midnight. Register a walk-in or an ambulance arrival and it opens an OPD encounter the same moment it is triaged."
            : "Nobody has come through the emergency door since midnight, and nobody from an earlier day is still waiting. The front desk and the nurses register arrivals; each appears here the moment it is triaged.",
          // Secondary: the page header's Register Arrival is the one primary for
          // that action (D21, D-50, UI-49: one main button per action).
          action: canRegister ? (
            <Link
              href="/emergency/new"
              className={cn(buttonVariants({ variant: "secondary", size: "md" }), "w-full sm:w-auto")}
            >
              <Siren size={15} strokeWidth={2} aria-hidden />
              Register Arrival
            </Link>
          ) : (
            // A doctor's worklist is the OPD Queue, not the dashboard the doctor lands on (15 Nov 2026).
            <Link
              href={user.role === "doctor" ? "/doctor" : landingFor(user.role)}
              className={buttonVariants({ variant: "secondary", size: "md" })}
            >
              Back to My Worklist
            </Link>
          ),
        }}
      />
    </>
  );
}
