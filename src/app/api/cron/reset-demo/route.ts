import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { bearerMatches } from "@/lib/cron-auth";
import { resetAllowed } from "@/lib/deployment";
import { resetDemoData } from "@/lib/demo-reset";
import { recordSecurityEvent, requestSource } from "@/lib/security-log";

export const dynamic = "force-dynamic";
// The wipe and seed take most of a minute on a cold function.
export const maxDuration = 60;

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
 *   200  { ok: true, at } once every table was emptied and seeded again, the
 *        reset recorded as the first security event of the fresh data
 *        ("Demo data reset", done by nobody signed in).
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
  try {
    const { at } = await resetDemoData("the nightly schedule");
    await recordSecurityEvent(db, {
      action: "demo.reset",
      actorId: null,
      summary: `The nightly schedule reset the demo data at ${at}: every table was emptied and seeded again`,
      changes: [{ field: "Started by", from: null, to: "Nightly schedule" }],
      source,
    });
    return NextResponse.json({ ok: true, at });
  } catch (e) {
    // The message only, never the request: a failed query's values are
    // already withheld from it (@/lib/db/redact), and a refused
    // HMS_SEED_PASSWORD says so here before anything is wiped.
    console.error(`[hms] Nightly Reset Demo failed: ${e instanceof Error ? e.message : "unknown error"}`);
    return NextResponse.json({ error: "Reset failed." }, { status: 500 });
  }
}

/** A HEAD request never runs the reset (Next.js would otherwise answer it with GET). */
export function HEAD() {
  return new NextResponse(null, { status: 405, headers: { Allow: "GET" } });
}
