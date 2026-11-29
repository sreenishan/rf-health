import { Timer } from "lucide-react";
import { requirePageAccess } from "@/lib/auth";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge, type Tone } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { jobsOverview } from "@/lib/jobs/data";
import { JOBS, isStaleRun, jobByName, scheduleText } from "@/lib/jobs/rules";
import { ROLE_LABEL } from "@/lib/role-labels";
import { fmtDateTime } from "@/lib/utils";
import type { JobRun } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Background Jobs: each scheduled job, when it runs, its last run and what it
 * found, the latest runs of any job and the alerts still showing. The
 * administrator's only (NAV_BY_ROLE), and read only: jobs are started by
 * Vercel Cron or the hospital server's runner (npm run jobs), never from here.
 * The runs and alerts tables come with migration 0034 (background_jobs);
 * until then the page says so and lists the jobs alone.
 */

const RUN_TONE: Record<JobRun["status"], Tone> = { running: "info", ok: "ok", failed: "critical" };
const RUN_LABEL: Record<JobRun["status"], string> = { running: "Running", ok: "OK", failed: "Failed" };

/**
 * A run's badge. One still marked running past the timeout (isStaleRun: 2
 * minutes on Vercel, 30 on the hospital server) was killed or crashed and
 * never closed: "Did not finish"; the next call in the period runs it again.
 */
function RunBadge({ run, now }: { run: JobRun; now: Date }) {
  if (isStaleRun(run, now, Boolean(process.env.VERCEL))) return <Badge tone="warn">Did not finish</Badge>;
  return <Badge tone={RUN_TONE[run.status]}>{RUN_LABEL[run.status]}</Badge>;
}
const SEVERITY_TONE: Record<string, Tone> = { critical: "critical", warn: "warn", info: "info" };
const SEVERITY_LABEL: Record<string, string> = { critical: "Critical", warn: "Follow up", info: "Report" };
const TRIGGER_LABEL: Record<JobRun["trigger"], string> = { cron: "Vercel Cron", cli: "Server runner", forced: "Run again by hand" };

export default async function BackgroundJobsPage() {
  await requirePageAccess();
  const now = new Date();
  const data = await jobsOverview(now);

  return (
    <>
      <PageHeader
        title="Background Jobs"
        subtitle="Scheduled checks that alert staff and record what they found. Read only: they run on Vercel Cron or on the hospital server's runner."
      />
      <div className="flex min-w-0 flex-col gap-stack">
        {!data.ready && (
          <Notice tone="warn" title="Not set up in this database yet">
            The tables that record runs and alerts arrive with the next migration. Until it is applied, a job that is called does nothing and says so.
          </Notice>
        )}

        <Panel title="Jobs" note={`${JOBS.length} jobs`} bodyClassName="p-0">
          <Table aria-label="Background jobs">
            <THead>
              <TR>
                <TH>Job</TH>
                <TH>Schedule</TH>
                <TH>Runs on</TH>
                <TH>Last run</TH>
                <TH>Result</TH>
              </TR>
            </THead>
            <TBody>
              {JOBS.map((j) => {
                const last = data.ready ? data.last.get(j.name) : undefined;
                return (
                  <TR key={j.name} data-job={j.name}>
                    <TD className="min-w-[240px] align-top">
                      <span className="block font-medium text-ink">{j.label}</span>
                      <span className="mt-[2px] block text-caption text-ink-3">{j.what}</span>
                    </TD>
                    <TD className="whitespace-nowrap align-top">{scheduleText(j)}</TD>
                    <TD className="whitespace-nowrap align-top">{j.vercel ? "Vercel and server" : "Hospital server only"}</TD>
                    <TD className="whitespace-nowrap align-top tnum">{last ? fmtDateTime(last.startedAt) : "Not run yet"}</TD>
                    <TD className="min-w-[220px] align-top">
                      {last ? (
                        <>
                          <RunBadge run={last} now={now} />
                          {last.summary && <span className="mt-[4px] block text-caption text-ink-2">{last.summary}</span>}
                        </>
                      ) : (
                        <span className="text-ink-3">No run recorded</span>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Panel>

        {data.ready && (
          <Panel title="Alerts showing now" note={`${data.alerts.length} alerts`} bodyClassName="p-0">
            {data.alerts.length === 0 ? (
              <EmptyState variant="line" title="No job alert is showing. Each job's next run raises any it finds." />
            ) : (
              <Table aria-label="Alerts showing now">
                <THead>
                  <TR>
                    <TH>Alert</TH>
                    <TH>For</TH>
                    <TH>Job</TH>
                    <TH>Raised</TH>
                    <TH>Shown until</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.alerts.map((a) => (
                    <TR key={a.id}>
                      <TD className="min-w-[260px]">
                        <Badge tone={SEVERITY_TONE[a.severity] ?? "neutral"}>{SEVERITY_LABEL[a.severity] ?? a.severity}</Badge>
                        <span className="mt-[4px] block text-ink">{a.text}</span>
                      </TD>
                      <TD className="whitespace-nowrap">{a.audienceRole ? (ROLE_LABEL[a.audienceRole] ?? a.audienceRole) : "One login"}</TD>
                      <TD className="whitespace-nowrap">{jobByName(a.job)?.label ?? a.job}</TD>
                      <TD className="whitespace-nowrap tnum">{fmtDateTime(a.updatedAt)}</TD>
                      <TD className="whitespace-nowrap tnum">{fmtDateTime(a.expiresAt)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        )}

        {data.ready && (
          <Panel title="Latest runs" note={`${data.recent.length} shown`} bodyClassName="p-0">
            {data.recent.length === 0 ? (
              <EmptyState
                icon={<Timer size={18} strokeWidth={1.75} aria-hidden />}
                title="No run recorded yet"
                message="Runs appear here once Vercel Cron or the hospital server's runner (npm run jobs -- due) calls the jobs."
              />
            ) : (
              <Table aria-label="Latest runs">
                <THead>
                  <TR>
                    <TH>Job</TH>
                    <TH>Period</TH>
                    <TH>Started by</TH>
                    <TH>Started</TH>
                    <TH>Result</TH>
                    <TH numeric>Alerts</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.recent.map((r) => (
                    <TR key={r.id}>
                      <TD className="whitespace-nowrap">{jobByName(r.job)?.label ?? r.job}</TD>
                      <TD className="whitespace-nowrap tnum">{r.runKey.split("#")[0]}</TD>
                      <TD className="whitespace-nowrap">{TRIGGER_LABEL[r.trigger]}</TD>
                      <TD className="whitespace-nowrap tnum">{fmtDateTime(r.startedAt)}</TD>
                      <TD className="min-w-[220px]">
                        <RunBadge run={r} now={now} />
                        {r.attempts > 1 && <span className="ml-[6px] text-caption text-ink-3">{`attempt ${r.attempts}`}</span>}
                        {r.summary && <span className="mt-[4px] block text-caption text-ink-2">{r.summary}</span>}
                      </TD>
                      <TD numeric>{r.alerts}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        )}
      </div>
    </>
  );
}
