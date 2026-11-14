import Link from "next/link";
import { FileCheck, FileClock, ScanLine } from "lucide-react";
import { markStudyPerformed, raiseRadiologyOrder } from "@/app/actions/diagnostics";
import { inr } from "@/lib/money";
import { ageSex, cn, fmtDate, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { DateTimeUnits } from "@/components/nowrap-units";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { waitedFor } from "@/app/(app)/lab/_lib/analytes";
import { awaitingStudy, openEncounters, radiologyRows } from "./_lib/queries";
import { studyOptions } from "./_lib/studies";
import { ClampedText, StudyCell } from "./_lib/ui";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { orderLocations } from "@/lib/order-location";
import { orderedByText } from "@/lib/investigation-stage";
import { consultantsOfRecord } from "@/lib/stay-movements";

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
 * Presentation (Wave 5): the figures are the wave's one figure card
 * (src/components/figure-card.tsx, the OPD Queue's look); the counts, and the
 * Awaiting Report panel, stay neutral, since no waiting threshold is agreed
 * for radiology yet (D-44; decision D24 line 7). Each row names the patient in
 * one identity cell (UI-06) and shows the clinical question on up to two
 * lines with the whole question in its tooltip (UI-16).
 */

/** Cell text one step under the body size, for the facts beside the identity and the study. */
const FACT = "text-label text-ink-2";

/**
 * Both lists are tables on a tablet and every laptop (from 660px of card, STACK_660) and stacked records on a
 * phone, so the wait and Mark Performed never go behind a sideways scroll. The names, the study (on a 100px floor;
 * a word longer than the column breaks inside it) and the clinical question wrap, the Clinical History heading
 * takes two lines where it must, the Performed time keeps its date and its time as units, and on To Perform the
 * wait is the order time's second line ("Ordered / Waiting", as on Pending Samples), so each list needs at most
 * about 610px: it fits a 768 tablet's card (about 703px with a scrollbar) and the 1024 window's with the labelled
 * rail kept open (about 679px).
 */
const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[660px]:py-[10px]";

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
  // Where each patient is and who asked (1.2a, 1.2b): the ordering doctor, else the consultant as of the order.
  const listed = [...toPerform, ...toReport].map((r) => r.encounter);
  const [locations, consultantAt] = await Promise.all([orderLocations(listed), consultantsOfRecord(listed)]);
  const askedBy = (r: (typeof rows)[number]) =>
    orderedByText(r.orderedByName, (consultantAt(r.encounter, r.order.orderedAt) ?? r.orderedBy).name);
  const reportedToday = rows.filter(
    (r) => r.report && sameDay(r.report.reportedAt, now)
  ).length;

  const encounters = raises ? await openEncounters() : [];
  const studies = raises ? await studyOptions() : [];
  const modalities = [...new Set(studies.map((s) => s.modality))];

  // Counts only, no tone: no waiting threshold is agreed for radiology yet (D-44).
  const figures: FigureCardItem[] = [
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

      <FigureCard label="Worklist summary" figures={figures} />

      <ReadOnlyNotice show={!raises && !performs && !reports} />

      <div className="space-y-stack">
        {/* ── Raising a study ─────────────────────────────────────────────── */}
        {raises && (
          <Panel
            title="Raise Study"
            note="against any open encounter; the study is charged at the service rate shown"
            bodyClassName="p-0"
          >
            {/* The chosen encounter reads whole ("Name · UHID · age / sex · IPD Dept · Consultant"), so it has the
                row's width from a tablet up. From 1280 the study, the clinical question and Raise Order share the
                next row; on a tablet and at 1024 (about 270px for the question with the labelled rail kept open)
                the study has a row of its own and the question shares the last with Raise Order, so its prompt
                ("The clinical question this study should answer") reads whole at every width. */}
            <form
              action={raiseRadiologyOrder}
              className="grid grid-cols-1 items-end gap-[12px] px-gutter-sm py-[16px] sm:px-gutter md:grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]"
            >
              <SubmissionToken />
              <div className="min-w-0 md:col-span-2 xl:col-span-3">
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

              <div className="min-w-0 md:col-span-2 xl:col-span-1">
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
        {/* D-44 (D24 line 7): neutral, as the counts are, until a waiting
            threshold is agreed for radiology; a waiting study alone is not a warning. */}
        <Panel
          title="Awaiting Report"
          note="performed and waiting on a radiologist; nothing prints until it is reported"
          bodyClassName="p-0"
        >
          {toReport.length === 0 ? (
            <EmptyState
              variant="compact"
              icon={<FileClock strokeWidth={2} />}
              title="No performed study is waiting to be read"
              message="Studies appear here the moment they are marked performed below."
            />
          ) : (
            <div className="@container">
              <Table role="table" aria-label="Studies awaiting report" className={S.table}>
                <THead role="rowgroup" className={S.head}>
                  <tr role="row">
                    <TH role="columnheader">Patient</TH>
                    {/* The two-line clinical question keeps at least 128px, taken from Study's share. */}
                    <TH role="columnheader" className="w-[20%] min-w-[100px]">
                      Study
                    </TH>
                    <TH role="columnheader" className="min-w-[128px] whitespace-normal">
                      Clinical History
                    </TH>
                    <TH role="columnheader" className="w-[150px]">
                      Performed
                    </TH>
                    <TH role="columnheader" className="w-[96px]">
                      Waiting
                    </TH>
                    <TH role="columnheader" className="w-[92px]" srLabel="Action" />
                  </tr>
                </THead>
                <TBody role="rowgroup" className={S.body}>
                  {toReport.map((r) => (
                    <TR key={r.order.id} role="row" clickable className={cn(S.row, "relative")}>
                      <td role="cell" className={cell(ROOMY, { full: true })}>
                        <PatientCell
                          name={r.patient.name}
                          href={`/radiology/report/${r.order.id}`}
                          stretch
                          uhid={r.patient.uhid}
                          age={r.patient.age}
                          sex={r.patient.sex}
                          meta={<span data-order-location>{locations.get(r.encounter.id)}</span>}
                        />
                      </td>
                      <td role="cell" data-label="Study" className={cell(ROOMY, { label: true })}>
                        <StudyCell name={r.order.studyName} modality={r.order.modality}>
                          <span className="min-w-0" data-ordered-by>
                            {askedBy(r)}
                          </span>
                        </StudyCell>
                        <span data-ordered-at className="mt-[2px] block text-caption tnum text-ink-3">
                          Ordered {fmtDate(r.order.orderedAt)}, {fmtTime(r.order.orderedAt)}
                        </span>
                      </td>
                      <td role="cell" data-label="Clinical History" className={cell(cn(ROOMY, FACT), { label: true })}>
                        <ClampedText text={r.order.clinicalHistory} />
                      </td>
                      <td role="cell" data-label="Performed" className={cell(cn("tnum", FACT), { label: true })}>
                        {/* The date, then the time as one unit: "am" never sits on a line of its own. */}
                        <DateTimeUnits at={r.order.performedAt} />
                      </td>
                      <td role="cell" data-label="Waiting" className={cell(cn("tnum", FACT), { label: true })}>
                        {r.order.performedAt ? waitedFor(r.order.performedAt, now) : "–"}
                      </td>
                      <td role="cell" className={cell(undefined, { end: true })}>
                        {/* The row's name link opens the study; this only shows where it leads. */}
                        <span aria-hidden className={buttonVariants({ variant: reports ? "primary" : "secondary", size: "sm" })}>
                          {reports ? "Report" : "View"}
                        </span>
                      </td>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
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
                <Link href="/radiology/reports" className={buttonVariants({ variant: "secondary", size: "md" })}>
                  See Reported Studies
                </Link>
              }
            />
          ) : (
            <div className="@container">
              <Table role="table" aria-label="Studies to perform" className={S.table}>
                <THead role="rowgroup" className={S.head}>
                  <tr role="row">
                    <TH role="columnheader">Patient</TH>
                    <TH role="columnheader" className="w-[22%] min-w-[100px]">
                      Study
                    </TH>
                    <TH role="columnheader" className="min-w-[128px] whitespace-normal">
                      Clinical History
                    </TH>
                    <TH role="columnheader" className="w-[96px] whitespace-normal">
                      <span className="whitespace-nowrap">Ordered /</span> Waiting
                    </TH>
                    {performs && <TH role="columnheader" className="w-[150px]" srLabel="Action" />}
                  </tr>
                </THead>
                <TBody role="rowgroup" className={S.body}>
                  {toPerform.map((r) => (
                    <TR key={r.order.id} role="row" className={S.row}>
                      <td role="cell" className={cell(ROOMY, { full: true })}>
                        <PatientCell
                          name={r.patient.name}
                          href={`/patients/${r.patient.id}`}
                          uhid={r.patient.uhid}
                          age={r.patient.age}
                          sex={r.patient.sex}
                          meta={<span data-order-location>{locations.get(r.encounter.id)}</span>}
                        />
                      </td>
                      <td role="cell" data-label="Study" className={cell(ROOMY, { label: true })}>
                        <StudyCell name={r.order.studyName} modality={r.order.modality}>
                          <span className="min-w-0" data-ordered-by>
                            {askedBy(r)}
                          </span>
                        </StudyCell>
                      </td>
                      <td role="cell" data-label="Clinical History" className={cell(cn(ROOMY, FACT), { label: true })}>
                        <ClampedText text={r.order.clinicalHistory} />
                      </td>
                      {/* The order's time, and the wait since it under it (they had a column each, as on Pending Samples). */}
                      <td role="cell" data-label="Ordered / Waiting" className={cell(cn("tnum whitespace-nowrap", FACT, ROOMY), { label: true })}>
                        <span data-ordered-at className="block">
                          {fmtDate(r.order.orderedAt)}
                          <span className="block">{fmtTime(r.order.orderedAt)}</span>
                        </span>
                        <span className="mt-[2px] block">{waitedFor(r.order.orderedAt, now)}</span>
                      </td>
                      {performs && (
                        <td role="cell" className={cell(undefined, { end: true })}>
                          <form action={markStudyPerformed}>
                            <input type="hidden" name="orderId" value={r.order.id} />
                            <input type="hidden" name="returnTo" value="/radiology" />
                            {/* Named for its row (the visible words first), as the coding worklist's Code is. */}
                            <SubmitButton
                              variant="secondary"
                              size="sm"
                              aria-label={`Mark Performed ${r.order.studyName}, ${r.patient.name}, ${r.patient.uhid}`}
                            >
                              Mark Performed
                            </SubmitButton>
                          </form>
                        </td>
                      )}
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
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
