import Link from "next/link";
import { FileCheck, FileClock, ScanLine } from "lucide-react";
import { markStudyPerformed, raiseRadiologyOrder } from "@/app/actions/diagnostics";
import { inr } from "@/lib/money";
import { ageSex, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { PatientCell } from "@/components/patient-cell";
import { waitedFor } from "@/app/(app)/lab/_lib/analytes";
import { awaitingStudy, openEncounters, radiologyRows } from "./_lib/queries";
import { studyOptions } from "./_lib/studies";
import { ClampedText, StudyCell } from "./_lib/ui";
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
 *
 * Presentation (Wave 5): the figures are the shared figure card (StatCell and
 * FigureValue, as on the OPD Queue); the counts stay neutral, since no waiting
 * threshold is agreed for radiology yet (D-44). Each row names the patient in
 * one identity cell (UI-06) and shows the clinical question on up to two
 * lines with the whole question in its tooltip (UI-16).
 */

/** Cell text one step under the body size, for the facts beside the identity and the study. */
const FACT = "text-[12.5px] text-ink-2";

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

  const figures = [
    { label: "To Perform", icon: ScanLine, value: toPerform.length, note: "ordered, not yet acquired" },
    { label: "Awaiting Report", icon: FileClock, value: toReport.length, note: "waiting on a radiologist" },
    { label: "Reported Today", icon: FileCheck, value: reportedToday, note: "signed today" },
  ];

  return (
    <>
      <PageHeader
        title="Radiology Worklist"
        subtitle={`Imaging department · ${fmtDate(now)}`}
        actions={
          <Link href="/radiology/reports" className={buttonVariants({ variant: "secondary" })}>
            <FileCheck size={14} strokeWidth={2} aria-hidden />
            Reported Studies
          </Link>
        }
      />

      {/* ── Figures ───────────────────────────────────────────────────────
          One card of three cells with hairline separators (the OPD Queue's
          look): two a row on a phone, three from a 480px card up. */}
      <section aria-label="Worklist summary" className="@container mb-[20px]">
        <Card as="div">
          <ul className="grid grid-cols-2 gap-px bg-line @min-[480px]:grid-cols-3">
            {figures.map(({ label, icon: Icon, value, note }, i) => (
              <StatCell
                key={label}
                label={label}
                icon={<Icon strokeWidth={2} />}
                className={i === figures.length - 1 ? "col-span-2 @min-[480px]:col-span-1" : undefined}
              >
                <FigureValue value={value} className="mt-[6px]" />
                <span className="mt-[2px] text-label text-ink-3">{note}</span>
              </StatCell>
            ))}
          </ul>
        </Card>
      </section>

      <ReadOnlyNotice show={!raises && !performs && !reports} />

      <div className="space-y-[20px]">
        {/* ── Raising a study ─────────────────────────────────────────────── */}
        {raises && (
          <Panel
            title="Raise Study"
            note="against any open encounter; the study is charged at the service rate shown"
            bodyClassName="p-0"
          >
            <form
              action={raiseRadiologyOrder}
              className="grid grid-cols-1 items-end gap-[12px] px-gutter-sm py-[16px] sm:px-gutter md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto]"
            >
              <SubmissionToken />
              <div className="min-w-0">
                <Label htmlFor="encounterId" required>
                  Patient / Encounter
                </Label>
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
                <Label htmlFor="serviceId" required>
                  Study
                </Label>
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
                <Label htmlFor="clinicalHistory" required>
                  Clinical History
                </Label>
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

        {/* ── Acquired, awaiting a radiologist ─────────────────────────────── */}
        <Panel
          className={toReport.length > 0 ? "border-warn-border" : undefined}
          title="Awaiting Report"
          note="performed and waiting on a radiologist; nothing prints until it is reported"
          bodyClassName="p-0"
        >
          {toReport.length === 0 ? (
            <EmptyState
              variant="compact"
              icon={<FileClock strokeWidth={2} />}
              title="No performed study is waiting to be read."
              message="Studies appear here the moment they are marked performed below."
            />
          ) : (
            <Table className="min-w-[760px]">
              <THead className="bg-warn-soft [&_th]:border-warn-border">
                <TR>
                  <TH>Patient</TH>
                  <TH className="w-[26%]">Study</TH>
                  <TH>Clinical History</TH>
                  <TH className="w-[150px]">Performed</TH>
                  <TH className="w-[96px]">Waiting</TH>
                  <TH className="w-[92px]" srLabel="Action" />
                </TR>
              </THead>
              <TBody>
                {toReport.map((r) => (
                  <TR key={r.order.id} clickable className="relative hover:bg-warn-soft/50">
                    <TD className="py-[10px]">
                      <PatientCell
                        name={r.patient.name}
                        href={`/radiology/report/${r.order.id}`}
                        stretch
                        uhid={r.patient.uhid}
                        age={r.patient.age}
                        sex={r.patient.sex}
                      />
                    </TD>
                    <TD className="py-[10px]">
                      <StudyCell name={r.order.studyName} modality={r.order.modality} />
                    </TD>
                    <TD className={`py-[10px] ${FACT}`}>
                      <ClampedText text={r.order.clinicalHistory} />
                    </TD>
                    <TD className={`tnum ${FACT}`}>{fmtDateTime(r.order.performedAt)}</TD>
                    <TD className={`tnum ${FACT}`}>
                      {r.order.performedAt ? waitedFor(r.order.performedAt, now) : "–"}
                    </TD>
                    <TD className="text-right">
                      {/* The row's name link opens the study; this only shows where it leads. */}
                      <span aria-hidden className={buttonVariants({ size: "sm" })}>
                        {reports ? "Report" : "View"}
                      </span>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Panel>

        {/* ── Ordered, not yet acquired ────────────────────────────────────── */}
        <Panel title="To Perform" note="ordered studies, longest wait first" bodyClassName="p-0">
          {toPerform.length === 0 ? (
            <EmptyState
              icon={<ScanLine strokeWidth={1.75} />}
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
            <Table className="min-w-[820px]">
              <THead>
                <TR>
                  <TH>Patient</TH>
                  <TH className="w-[28%]">Study</TH>
                  <TH>Clinical History</TH>
                  <TH className="w-[84px]">Ordered</TH>
                  <TH className="w-[96px]">Waiting</TH>
                  {performs && <TH className="w-[150px]" srLabel="Action" />}
                </TR>
              </THead>
              <TBody>
                {toPerform.map((r) => (
                  <TR key={r.order.id}>
                    <TD className="py-[10px]">
                      <PatientCell
                        name={r.patient.name}
                        href={`/patients/${r.patient.id}`}
                        uhid={r.patient.uhid}
                        age={r.patient.age}
                        sex={r.patient.sex}
                      />
                    </TD>
                    <TD className="py-[10px]">
                      <StudyCell name={r.order.studyName} modality={r.order.modality}>
                        <span className="min-w-0">{r.orderedBy.name}</span>
                      </StudyCell>
                    </TD>
                    <TD className={`py-[10px] ${FACT}`}>
                      <ClampedText text={r.order.clinicalHistory} />
                    </TD>
                    <TD className={`tnum ${FACT}`}>{fmtTime(r.order.orderedAt)}</TD>
                    <TD className={`tnum ${FACT}`}>{waitedFor(r.order.orderedAt, now)}</TD>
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
      </div>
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
