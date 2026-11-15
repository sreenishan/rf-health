import { NextResponse } from "next/server";
import { bearerMatches } from "@/lib/cron-auth";
import { resetAllowed } from "@/lib/deployment";
import { resetDemoData } from "@/lib/demo-reset";
import { recordSecurityEvent, requestSource } from "@/lib/security-log";

export const dynamic = "force-dynamic";
// The wipe and the seed are one transaction of sequential statements (about
// 1,400 round trips: 386 s measured on mig_p0 from a laptop at 272 ms per round
// trip, so a few seconds from bom1 to Supabase Mumbai at 1-3 ms).
// 300 s leaves wide headroom for a slow night and is within Vercel's limit with
// Fluid compute (on by default for new projects, Hobby included).
export const maxDuration = 300;

/**
 * The nightly demo reset (owner decision, 14 Nov 2026), called by Vercel Cron
 * (vercel.json "crons": 20:30 UTC, 02:00 IST). The one route that answers
 * without a session: it is not for people, and it names no patient. It runs
 * the very Reset Demo the administrator's button runs (resetDemoData, from
 * @/lib/demo-reset), only:
 *
 *   401  unless the request carries `Authorization: Bearer <CRON_SECRET>`
 *        (compared in constant time); also whenever CRON_SECRET is unset or
 *        empty, so a deployment without a secret is never open. Vercel sends
 *        the project's CRON_SECRET as that header by itself.
 *   403  unless this deployment allows a reset (resetAllowed: HMS_ALLOW_RESET=1,
 *        and on a production-marked deployment HMS_PUBLIC_DEMO=1 too).
 *   409  while another reset is running (its advisory lock is held): nothing
 *        changed.
 *   200  { ok: true, at } once every table was emptied and seeded again, the
 *        reset recorded as the first security event of the fresh data
 *        ("Demo data reset", done by nobody signed in), in one transaction.
 *   500  the reset failed and was rolled back: the data is as it was.
 *
 * Nothing it logs or answers carries the secret, a header or any record.
 */
export async function GET(request: Request) {
  if (!bearerMatches(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Not authorised." }, { status: 401 });
  }
  if (!resetAllowed()) {
    return NextResponse.json({ error: "Reset is switched off on this deployment." }, { status: 403 });
  }
  const source = await requestSource();
  const t0 = Date.now();
  try {
    // The event is written inside the reset's transaction: the reset and its
    // record commit together, and an answer of 200 means both are there.
    const { at, outcome } = await resetDemoData("the nightly schedule", (tx, startedAt) =>
      recordSecurityEvent(tx, {
        action: "demo.reset",
        actorId: null,
        summary: `The nightly schedule reset the demo data at ${startedAt}: every table was emptied and seeded again`,
        changes: [{ field: "Started by", from: null, to: "Nightly schedule" }],
        source,
      })
    );
    if (outcome === "already-running") {
      return NextResponse.json({ error: "A reset is already running. Nothing was changed." }, { status: 409 });
    }
    console.warn(`[hms] Nightly Reset Demo done in ${Date.now() - t0} ms`);
    return NextResponse.json({ ok: true, at });
  } catch (e) {
    // Rolled back: the data is as it was. The message only, never the request:
    // a failed query's values are already withheld from it (@/lib/db/redact),
    // and a refused HMS_SEED_PASSWORD says so here before anything is wiped.
    const cause = (e as { cause?: { code?: unknown; message?: unknown } })?.cause;
    const why = cause ? ` (${typeof cause.code === "string" ? cause.code : "no code"}: ${typeof cause.message === "string" ? cause.message : "no message"})` : "";
    console.error(`[hms] Nightly Reset Demo failed and was rolled back after ${Date.now() - t0} ms: ${e instanceof Error ? e.message : "unknown error"}${why}`);
    return NextResponse.json({ error: "Reset failed. Nothing was changed." }, { status: 500 });
  }
}

/** A HEAD request never runs the reset (Next.js would otherwise answer it with GET). */
export function HEAD() {
  return new NextResponse(null, { status: 405, headers: { Allow: "GET" } });
}
