import Link from "next/link";
import { FileCheck, ScanLine } from "lucide-react";
import { markStudyPerformed, raiseRadiologyOrder } from "@/app/actions/diagnostics";
import { inr } from "@/lib/money";
import { ageSex, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { waitedFor } from "@/app/(app)/lab/_lib/analytes";
import { awaitingStudy, openEncounters, radiologyRows } from "./_lib/queries";
import { studyOptions } from "./_lib/studies";
import { ModalityTag } from "./_lib/ui";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

export const dynamic = "force-dynamic";

/**
 * The radiology worklist, in the two states the department works in: studies
 * asked for and not yet acquired, then studies acquired and not yet reported.
 * A study leaves this screen only forwards — once reported it lives on the
 * reported studies screen and is printable from there.
 *
 * Studies arrive two ways: a consultant orders one from the consultation
 * screen or the inpatient chart (it lands here as ordered), or the department
 * desk raises one with the bar at the top, against any encounter still open.
 */

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <Stat
      label={label}
      value={
        <span className="block text-[24px] font-semibold leading-none tracking-[-0.02em]">
          {value}
        </span>
      }
    />
  );
}

export default async function RadiologyWorklistPage() {
  const user = await requirePageAccess();
  const now = new Date();
  const rows = await radiologyRows();
  // Raising, performing and reporting studies are the radiology desk's:
  // anyone else (the administrator, D-09) reads the worklist.
  const raises = canAct(user.role, "raiseRadiologyOrder");
  const performs = canAct(user.role, "markStudyPerformed");
  const reports = canAct(user.role, "saveRadiologyReport");
  // Not a study still to start on a visit closed without a consultation.
  const toPerform = rows.filter(awaitingStudy);
  const toReport = rows.filter((r) => r.order.status === "performed");
  const reportedToday = rows.filter(
    (r) => r.report && sameDay(r.report.reportedAt, now)
  ).length;

  const encounters = raises ? await openEncounters() : [];
  const studies = raises ? await studyOptions() : [];
  const modalities = [...new Set(studies.map((s) => s.modality))];

  return (
    <>
      <PageHeader
        title="Radiology Worklist"
        subtitle={`Imaging department · ${fmtDate(now)}`}
        actions={
          <Link href="/radiology/reports" className={buttonVariants({ variant: "secondary" })}>
            <FileCheck size={14} strokeWidth={2} />
            Reported Studies
          </Link>
        }
      />

      <StatStrip className="py-3">
        <Figure label="To Perform" value={toPerform.length} />
        <Figure label="Awaiting Report" value={toReport.length} />
        <Figure label="Reported Today" value={reportedToday} />
      </StatStrip>

      <ReadOnlyNotice show={!raises && !performs && !reports} />

      {/* ── Raising a study ─────────────────────────────────────────────────── */}
      {raises && (
        <Panel
          title={
            <div className="flex items-baseline gap-2">
              <h2 className="text-[12px] font-semibold text-ink">Raise Study</h2>
              <span className="text-[11px] text-ink-3">
                against any open encounter; the study is charged at the service rate shown
              </span>
            </div>
          }
          bodyClassName="p-0"
        >
          <form
            action={raiseRadiologyOrder}
            className="grid grid-cols-1 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] items-end gap-2 px-3 py-2.5"
          >
            <SubmissionToken />
            <div className="min-w-0">
              <label className="microlabel mb-1 block" htmlFor="encounterId">
                Patient / Encounter
              </label>
              <Select id="encounterId" name="encounterId" required defaultValue="">
                <option value="" disabled>
                  Select an open encounter
                </option>
                {encounters.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.patientName} · {e.uhid} · {ageSex(e.age, e.sex)} · {e.type.toUpperCase()}{" "}
                    {e.department} · {e.consultantName}
                  </option>
                ))}
              </Select>
            </div>

            <div className="min-w-0">
              <label className="microlabel mb-1 block" htmlFor="serviceId">
                Study
              </label>
              <Select id="serviceId" name="serviceId" required defaultValue="">
                <option value="" disabled>
                  Select a study
                </option>
                {modalities.map((m) => (
                  <optgroup key={m} label={m}>
                    {studies
                      .filter((s) => s.modality === m)
                      .map((s) => (
                        <option key={s.serviceId} value={s.serviceId}>
                          {s.name} · {inr(s.rate)}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </Select>
            </div>

            <div className="min-w-0">
              <label className="microlabel mb-1 block" htmlFor="clinicalHistory">
                Clinical History
              </label>
              <Input
                id="clinicalHistory"
                name="clinicalHistory"
                required
                autoComplete="off"
                placeholder="The clinical question this study should answer"
                className={PROMPT_PLACEHOLDER}
              />
            </div>

            <SubmitButton>Raise Order</SubmitButton>
          </form>
        </Panel>
      )}

      {/* ── Acquired, awaiting a radiologist ───────────────────────────────── */}
      <Panel
        className={toReport.length > 0 ? "mt-4 border-warn-border" : "mt-4"}
        title={
          <div className="flex items-baseline gap-2">
            <h2 className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
              {toReport.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-warn" />}
              Awaiting Report
            </h2>
            <span className="text-[11px] text-ink-3">
              performed and waiting on a radiologist; nothing prints until it is reported
            </span>
          </div>
        }
        bodyClassName="p-0"
      >
        {toReport.length === 0 ? (
          <p className="px-3 py-4 text-[12px] leading-relaxed text-ink-3">
            No performed study is waiting to be read. Studies appear here the moment they are
            marked performed below.
          </p>
        ) : (
          <Table>
            <THead className="bg-warn-soft [&_th]:border-warn-border">
              <TR>
                <TH>Patient</TH>
                <TH className="w-[132px]">UHID</TH>
                <TH className="w-[248px]">Study</TH>
                <TH className="w-[96px]">Modality</TH>
                <TH>Clinical History</TH>
                <TH className="w-[150px]">Performed</TH>
                <TH className="w-[88px]">Waiting</TH>
                <TH className="w-[92px]" />
              </TR>
            </THead>
            <TBody>
              {toReport.map((r) => (
                <TR key={r.order.id} clickable className="relative hover:bg-warn-soft/50">
                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/radiology/report/${r.order.id}`}
                      className="font-semibold tracking-[-0.005em] text-ink after:absolute after:inset-0 hover:text-accent"
                    >
                      {r.patient.name}
                    </Link>
                  </TD>
                  <TDCode>{r.patient.uhid}</TDCode>
                  <TD className="text-ink">{r.order.studyName}</TD>
                  <TD>
                    <ModalityTag modality={r.order.modality} />
                  </TD>
                  <TD className="max-w-0 truncate text-[12px] text-ink-2">
                    {r.order.clinicalHistory ?? "–"}
                  </TD>
                  <TD className="tnum text-[12px] text-ink-2">
                    {fmtDateTime(r.order.performedAt)}
                  </TD>
                  <TD className="tnum text-[12px] text-ink-2">
                    {r.order.performedAt ? waitedFor(r.order.performedAt, now) : "–"}
                  </TD>
                  <TD className="text-right">
                    <span className={buttonVariants({ size: "sm" })}>{reports ? "Report" : "View"}</span>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Panel>

      {/* ── Ordered, not yet acquired ──────────────────────────────────────── */}
      <Panel
        className="mt-4"
        title={
          <div className="flex items-baseline gap-2">
            <h2 className="text-[12px] font-semibold text-ink">To Perform</h2>
            <span className="text-[11px] text-ink-3">ordered studies, longest wait first</span>
          </div>
        }
        bodyClassName="p-0"
      >
        {toPerform.length === 0 ? (
          <EmptyState
            icon={<ScanLine size={26} strokeWidth={1.5} />}
            title="Nothing is waiting to be performed"
            message={
              raises
                ? "Every study raised has been acquired. Raise the next study against an open encounter using the bar above."
                : "Every study raised has been acquired."
            }
            action={
              <Link href="/radiology/reports" className={buttonVariants({ size: "md" })}>
                See reported studies
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH className="w-[132px]">UHID</TH>
                <TH className="w-[68px] whitespace-nowrap">Age / Sex</TH>
                <TH className="w-[248px]">Study</TH>
                <TH className="w-[96px]">Modality</TH>
                <TH>Clinical History</TH>
                <TH className="w-[150px]">Consultant</TH>
                <TH className="w-[78px]">Ordered</TH>
                <TH className="w-[88px]">Waiting</TH>
                {performs && <TH className="w-[136px]" />}
              </TR>
            </THead>
            <TBody>
              {toPerform.map((r) => (
                <TR key={r.order.id}>
                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/patients/${r.patient.id}`}
                      className="font-semibold tracking-[-0.005em] text-ink hover:text-accent hover:underline"
                    >
                      {r.patient.name}
                    </Link>
                  </TD>
                  <TDCode>{r.patient.uhid}</TDCode>
                  <TD className="tnum text-[12px] text-ink-2">
                    {ageSex(r.patient.age, r.patient.sex)}
                  </TD>
                  <TD className="text-ink">{r.order.studyName}</TD>
                  <TD>
                    <ModalityTag modality={r.order.modality} />
                  </TD>
                  <TD className="max-w-0 truncate text-[12px] text-ink-2">
                    {r.order.clinicalHistory ?? "–"}
                  </TD>
                  <TD className="text-[12px] text-ink-2">{r.orderedBy.name}</TD>
                  <TD className="tnum text-[12px] text-ink-2">{fmtTime(r.order.orderedAt)}</TD>
                  <TD className="tnum text-[12px] text-ink-2">
                    {waitedFor(r.order.orderedAt, now)}
                  </TD>
                  {performs && (
                    <TD className="text-right">
                      <form action={markStudyPerformed}>
                        <input type="hidden" name="orderId" value={r.order.id} />
                        <input type="hidden" name="returnTo" value="/radiology" />
                        <SubmitButton variant="secondary" size="sm">
                          Mark Performed
                        </SubmitButton>
                      </form>
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Panel>
    </>
  );
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
