import { NextResponse } from "next/server";
import { bearerMatches } from "@/lib/cron-auth";
import { runJob } from "@/lib/jobs/runner";
import { jobByName } from "@/lib/jobs/rules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * One background job, called by Vercel Cron (proposed schedules in
 * docs/BACKGROUND_JOBS.md; vercel.json is unchanged until the owner approves).
 * Like the nightly reset, it answers without a session and only to
 * `Authorization: Bearer <CRON_SECRET>` (constant time; an unset secret is
 * never open). The same job code runs offline as `npm run jobs -- <name>`.
 *
 *   401  no or wrong bearer (also when CRON_SECRET is unset)
 *   404  no such job
 *   409  the job runs on the hospital server only (the nightly backup)
 *   503  the job tables are not in this database yet (0034)
 *   500  the job failed (recorded as failed; the next call in the period retries)
 *   200  { ok, job, runKey, outcome: "ran" | "skipped", alerts }
 *
 * The answer carries counts and the run key only, never a record.
 */
export async function GET(request: Request, { params }: { params: Promise<{ job: string }> }) {
  if (!bearerMatches(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Not authorised." }, { status: 401 });
  }
  const { job } = await params;
  if (!jobByName(job)) return NextResponse.json({ error: "No such job." }, { status: 404 });
  const r = await runJob(job, { trigger: "cron", onVercel: true });
  const status =
    r.outcome === "offline-only" ? 409 : r.outcome === "not-set-up" ? 503 : r.outcome === "failed" ? 500 : r.outcome === "unknown-job" ? 404 : 200;
  return NextResponse.json(
    status === 200 ? { ok: true, job: r.job, runKey: r.runKey, outcome: r.outcome, alerts: r.alerts } : { error: status === 500 ? "The job failed. The run is recorded as failed on the Background Jobs page." : r.summary, job: r.job, outcome: r.outcome },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

/** A HEAD request never runs a job (Next.js would otherwise answer it with GET). */
export function HEAD() {
  return new NextResponse(null, { status: 405, headers: { Allow: "GET" } });
}
