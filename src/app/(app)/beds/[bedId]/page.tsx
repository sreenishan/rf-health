import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, desc, eq } from "drizzle-orm";
import { appUser, clinicalNote, consultant, db, encounter, nursingNote, patient, vitals } from "@/lib/db";
import {
  markBedClean,
  releaseBed,
  reserveBed,
  returnBedToService,
  sendBedToMaintenance,
} from "@/app/actions/beds";
import { MAINTENANCE_REASONS } from "@/lib/constants";
import { BedDouble, CalendarClock, LogIn, LogOut, Sparkles, Unlock, Wrench, type LucideIcon } from "lucide-react";
import { getTemplate } from "@/lib/templates";
import { dayOfStay, inr } from "@/lib/money";
import { cn, fmtDateTime } from "@/lib/utils";
import { Badge, StatusBadge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { TextLink } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { Label, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel, Stat } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_500, STACK_860, stackCell } from "@/components/ui/stacked-table";
import { TONE_SOFT } from "@/components/ui/tone";
import { PatientHeader } from "@/components/patient-header";
import { BED_STATE_LABEL, findBoardBed } from "../board-data";
import { BED_STATE_TONE } from "../board-ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { patientsInStay } from "@/lib/open-stay";
import { recordedByText, recorderName } from "@/lib/recorded-by";
import { recorderNames } from "@/lib/signers";
import { freeBedsByWard, stayMovements } from "@/lib/stay-movements";
import { StayMovementsList, TransferBedForm } from "@/components/stay-transfers";
import { parseId } from "@/lib/ids";
import { HistoryReading, spo2Flag, tempFlag } from "../../doctor/_lib/vitals";
import { BackLink } from "@/components/back-link";

export const dynamic = "force-dynamic";

/**
 * The stay's clinical notes: a table from 500px of card (its four columns need about 440px), so it is a table
 * in the side-by-side column at 1280 and 1440 (about 530 and 620px) as on a tablet, and stacked records on a phone.
 */
const S = STACK_500;
/**
 * The stay's vitals: a table from 860px of card, stacked records below. With a Fever or Low SpO₂ pill and a
 * named recorder it needs about 760px, more than a tablet's card or a 1024 window's with the menu open.
 */
const VS = STACK_860;

/** A template key that predates a template file must not take the page down. */
function noteTitle(templateKey: string, department: string): string {
  try {
    return getTemplate(templateKey).title;
  } catch {
    return `${department} Clinical Note`;
  }
}

/**
 * One bed's page. A free bed shows its state and the housekeeping actions for
 * it; an occupied bed shows the stay: the patient banner, the stay's facts,
 * the vitals history across the page (UI-48), bed moves, and the clinical and
 * nursing notes. The header breadcrumb is the one breadcrumb (no page
 * breadcrumb); "Back to Bed Board" is the way back on both, as the first
 * header action (the wave's one pattern: secondary, an arrow, "Back to …").
 */
export default async function BedDetailPage({ params }: { params: Promise<{ bedId: string }> }) {
  const user = await requirePageAccess();
  const { bedId: raw } = await params;
  const bedId = parseId(raw);
  if (!bedId) notFound();

  const found = await findBoardBed(bedId);
  if (!found) notFound();

  const { ward, bed } = found;
  const o = bed.occupant;

  // Everyone on the bed board can read a bed; each control is offered only to
  // the roles its screen or server action accepts.
  const role = user.role;
  const canReserve = canAct(role, "reserveBed");
  const canRelease = canAct(role, "releaseBed");
  const canClean = canAct(role, "markBedClean");
  const canMaintain = canAct(role, "sendBedToMaintenance");
  const canReturn = canAct(role, "returnBedToService");
  const canAdmit = canAct(role, "admitPatient") && canAccess(role, "/admissions/0/admit");
  const canOpenAdmissions = canAccess(role, "/admissions");
  // The way back where the page breadcrumb used to be (free and occupied bed alike).
  const backToBoard = (
    <BackLink href="/beds">Back to Bed Board</BackLink>
  );
  const readOnlyNote = (
    <p className="text-label text-ink-3">The front desk and ward nursing manage this bed.</p>
  );

  // ── A free bed: vacant, reserved, being cleaned or under maintenance ────
  if (!o) {
    const advised =
      bed.state === "vacant"
        ? (await db
                        .select({
                          encounterId: encounter.id,
                          patientId: encounter.patientId,
                          patientName: patient.name,
                          uhid: patient.uhid,
                          department: encounter.department,
                          consultantName: consultant.name,
                        })
                        .from(encounter)
                        .innerJoin(patient, eq(patient.id, encounter.patientId))
                        .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
                        .where(eq(encounter.status, "admission_advised"))
                        .orderBy(asc(encounter.startedAt)))
        : [];
    // A request whose patient is already in a bed on another encounter cannot
    // be admitted until that stay ends (one open stay per patient), so it is
    // not offered a bed to hold; reserveBed refuses it too.
    const inStay = await patientsInStay([...new Set(advised.map((r) => r.patientId))]);
    const requests = advised.filter((r) => !inStay.has(r.patientId));
    const since = bed.since ? fmtDateTime(bed.since) : null;

    return (
      <>
        <PageHeader
          title={`${ward.name} · ${bed.bedNumber}`}
          subtitle={`${ward.roomType} · ${inr(ward.dailyRate)} per day`}
          actions={backToBoard}
        />

        <Panel
          bodyClassName="p-gutter"
          title={
            <div className="flex min-w-0 flex-wrap items-center gap-x-[10px] gap-y-[4px]">
              <h2 className="text-card-title font-semibold text-ink">Bed Status</h2>
              <StatusPill tone={BED_STATE_TONE[bed.state]}>{BED_STATE_LABEL[bed.state]}</StatusPill>
              {since && <span className="tnum text-label text-ink-3">since {since}</span>}
            </div>
          }
        >
          {bed.state === "vacant" && !canReserve && !canMaintain && readOnlyNote}

          {bed.state === "vacant" && (canReserve || canMaintain) && (
            <div className="grid gap-[24px] lg:grid-cols-2">
              {canReserve && (
                <form action={reserveBed} className="min-w-0">
                  <input type="hidden" name="bedId" value={bed.id} />
                  <ActionHeading icon={CalendarClock}>Reserve for an admission</ActionHeading>
                  <p className="mt-[8px] text-label text-ink-3">
                    Hold this bed for a patient a consultant has advised admission for, while they are
                    on their way to the ward. Nobody else can be admitted into it.
                  </p>
                  {requests.length === 0 ? (
                    <p className="mt-[14px] rounded-control border border-dashed border-line-2 bg-surface-3 px-[12px] py-[10px] text-label text-ink-3">
                      {advised.length > 0
                        ? "The waiting requests are for patients already admitted on another visit. A patient holds one bed at a time, so none can be given a bed until that stay is discharged."
                        : "No admission requests are waiting. Requests appear when a consultant advises admission."}
                    </p>
                  ) : (
                    <div className="mt-[14px] flex flex-wrap items-end gap-[8px]">
                      <div className="min-w-[240px] flex-1">
                        <Label htmlFor="reserve-encounter">Patient</Label>
                        <Select
                          id="reserve-encounter"
                          name="encounterId"
                          required
                          defaultValue={String(requests[0].encounterId)}
                        >
                          {requests.map((r) => (
                            <option key={r.encounterId} value={r.encounterId}>
                              {r.patientName} ({r.uhid}) · {r.department}, {r.consultantName}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <SubmitButton variant="outline">
                        <CalendarClock size={15} strokeWidth={2} aria-hidden />
                        Reserve Bed
                      </SubmitButton>
                    </div>
                  )}
                </form>
              )}

              {canMaintain && (
                <form
                  action={sendBedToMaintenance}
                  className={
                    canReserve
                      ? "min-w-0 border-t border-line pt-[20px] lg:border-l lg:border-t-0 lg:pl-[24px] lg:pt-0"
                      : "min-w-0"
                  }
                >
                  <input type="hidden" name="bedId" value={bed.id} />
                  <ActionHeading icon={Wrench}>Take out of service</ActionHeading>
                  <p className="mt-[8px] text-label text-ink-3">
                    The bed stays on the board, hatched, and cannot be allocated until it is returned
                    to service.
                  </p>
                  <div className="mt-[14px] flex flex-wrap items-end gap-[8px]">
                    <div className="min-w-[220px] flex-1">
                      <Label htmlFor="maintenance-reason">Reason</Label>
                      {/* UI-B2-PREFILL: the reason starts empty and is required, so
                          the clerk chooses it every time (docs/CONVENTIONS.md,
                          Choices start empty). The server still refuses any
                          reason not on MAINTENANCE_REASONS. */}
                      <Select id="maintenance-reason" name="reason" required defaultValue="">
                        <option value="" disabled>
                          Choose a reason…
                        </option>
                        {MAINTENANCE_REASONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <SubmitButton variant="secondary">
                      <Wrench size={15} strokeWidth={2} aria-hidden />
                      Send to Maintenance
                    </SubmitButton>
                  </div>
                </form>
              )}
            </div>
          )}

          {bed.state === "reserved" && (
            <StateRow>
              <p className="max-w-[680px] text-body text-ink-2">
                Held for{" "}
                {bed.reservedFor ? (
                  <Link
                    href={`/patients/${bed.reservedFor.patientId}`}
                    className="font-semibold text-ink underline-offset-2 hover:text-accent hover:underline"
                  >
                    {bed.reservedFor.patientName}
                  </Link>
                ) : (
                  "an admission request"
                )}
                {bed.reservedFor && <span className="tnum text-ink-3"> ({bed.reservedFor.uhid})</span>}. Only
                that admission can use this bed.
              </p>
              {!canAdmit && !canRelease ? (
                readOnlyNote
              ) : (
                <div className="flex flex-wrap gap-[8px]">
                  {bed.reservedFor && canAdmit && (
                    <Link
                      href={`/admissions/${bed.reservedFor.encounterId}/admit`}
                      className={buttonVariants({ variant: "primary", size: "md" })}
                    >
                      <LogIn size={15} strokeWidth={2} aria-hidden />
                      Admit Now
                    </Link>
                  )}
                  {canRelease && (
                    <form action={releaseBed}>
                      <input type="hidden" name="bedId" value={bed.id} />
                      <SubmitButton variant="secondary">
                        <Unlock size={15} strokeWidth={2} aria-hidden />
                        Release Reservation
                      </SubmitButton>
                    </form>
                  )}
                </div>
              )}
            </StateRow>
          )}

          {bed.state === "cleaning" && (
            <StateRow>
              <p className="max-w-[680px] text-body text-ink-2">
                The last patient has left this bed (discharged or moved to another bed). Housekeeping
                marks it ready once it has been cleaned and made up; until then it cannot be allocated.
              </p>
              {canClean ? (
                <form action={markBedClean}>
                  <input type="hidden" name="bedId" value={bed.id} />
                  <SubmitButton>
                    <Sparkles size={15} strokeWidth={2} aria-hidden />
                    Mark Clean &amp; Ready
                  </SubmitButton>
                </form>
              ) : (
                readOnlyNote
              )}
            </StateRow>
          )}

          {bed.state === "maintenance" && (
            <StateRow>
              <p className="max-w-[680px] text-body text-ink-2">
                Out of service: <span className="font-semibold text-ink">{bed.note ?? "reason not recorded"}</span>.
              </p>
              {canReturn ? (
                <form action={returnBedToService}>
                  <input type="hidden" name="bedId" value={bed.id} />
                  <SubmitButton>
                    <BedDouble size={15} strokeWidth={2} aria-hidden />
                    Return to Service
                  </SubmitButton>
                </form>
              ) : (
                readOnlyNote
              )}
            </StateRow>
          )}
        </Panel>

        {bed.state === "vacant" && canOpenAdmissions && (
          <p className="mt-[12px] text-label text-ink-3">
            To admit someone now, open <TextLink href="/admissions">Admission Requests</TextLink> and
            choose this bed on the board.
          </p>
        )}
      </>
    );
  }

  // ── Occupied bed ───────────────────────────────────────────────────────
  const pt = (await db.select().from(patient).where(eq(patient.id, o.patientId)))[0];
  if (!pt) notFound();

  const notes = await db
      .select({
        id: clinicalNote.id,
        templateKey: clinicalNote.templateKey,
        createdAt: clinicalNote.createdAt,
        signed: clinicalNote.signed,
        // A ward round note a nurse entered on a doctor's behalf (1.4): awaiting a doctor's confirmation.
        enteredBy: clinicalNote.enteredBy,
        authorName: appUser.name,
      })
      .from(clinicalNote)
      .leftJoin(appUser, eq(appUser.id, clinicalNote.authoredBy))
      .where(eq(clinicalNote.encounterId, o.encounterId))
      .orderBy(desc(clinicalNote.createdAt), desc(clinicalNote.id));

  const vitalRows = await db
      .select()
      .from(vitals)
      .where(eq(vitals.encounterId, o.encounterId))
      .orderBy(desc(vitals.recordedAt), desc(vitals.id));

  const nursingRows = await db
      .select()
      .from(nursingNote)
      .where(eq(nursingNote.admissionId, o.admissionId))
      .orderBy(desc(nursingNote.recordedAt), desc(nursingNote.id));

  // Who recorded each vitals set and nursing note, by name.
  const recorders = await recorderNames([
    ...vitalRows.map((v) => v.recordedBy),
    ...nursingRows.map((n) => n.recordedBy),
  ]);

  const day = dayOfStay(o.admittedAt);

  // Bed moves and consultant changes during this stay (GAP-005). The front
  // desk (and the ward nurses) may move an admitted patient from here.
  const movements = (await stayMovements([o.admissionId])).get(o.admissionId) ?? [];
  const canMove = !o.dischargedAt && o.encounterStatus === "admitted" && canAct(role, "transferBed");
  const freeWards = canMove ? await freeBedsByWard() : [];

  return (
    <>
      {/* The day of stay is said in the banner's location chip and in Stay
          Details, nowhere else on the page (UI-48). */}
      <PageHeader
        title={`${ward.name} · ${bed.bedNumber}`}
        subtitle={`${ward.roomType} · ${inr(ward.dailyRate)} per day`}
        actions={
          <>
            {backToBoard}
            {canAccess(role, `/nurse/inpatients/${o.admissionId}`) && (
              <Link
                href={`/nurse/inpatients/${o.admissionId}`}
                className={buttonVariants({ variant: "secondary", size: "md" })}
              >
                Nurse Ward Chart
              </Link>
            )}
            {canAccess(role, `/doctor/inpatients/${o.admissionId}`) && (
              <Link
                href={`/doctor/inpatients/${o.admissionId}`}
                className={buttonVariants({ variant: "primary", size: "md" })}
              >
                Doctor&rsquo;s View
              </Link>
            )}
          </>
        }
      />

      <PatientHeader
        patient={pt}
        right={
          <>
            {bed.state === "discharge_pending" && (
              <StatusPill tone="warn" icon={<LogOut strokeWidth={2.25} />}>
                {BED_STATE_LABEL.discharge_pending}
              </StatusPill>
            )}
            <StatusBadge status={o.encounterStatus} />
          </>
        }
      />

      <div className="flex flex-col gap-stack">
        <Panel title="Stay Details" bodyClassName="@container p-gutter">
          <div className="grid grid-cols-2 gap-x-[24px] gap-y-[18px] @min-[560px]:grid-cols-3 @min-[960px]:grid-cols-6">
            <Stat label="Ward" value={ward.name} />
            <Stat label="Bed" value={<span className="tnum">{bed.bedNumber}</span>} />
            <Stat label="Admission Type" value={o.admissionType} />
            <Stat label="Admitted" value={fmtDateTime(o.admittedAt)} />
            <Stat label="Day of Stay" value={<span className="tnum">Day {day}</span>} />
            <Stat label="Room Rent" value={<span className="tnum">{inr(ward.dailyRate)}/day</span>} />
            <Stat label="Consultant" value={o.consultantName} />
            <Stat label="Department" value={o.department} />
            <Stat label="Attendant" value={o.attendantName ?? "–"} />
            <Stat
              label="Attendant Phone"
              value={<span className="tnum">{o.attendantPhone ?? "–"}</span>}
            />
            <Stat
              label="Advance Collected"
              value={<span className="tnum">{inr(o.advanceAmount)}</span>}
            />
            <Stat label="UHID" value={<span className="tnum">{o.uhid}</span>} />
          </div>
        </Panel>

        {/* UI-48: the vitals history takes the page's width under the stay, so
            every column is in view (it was clipped in the narrow side column). */}
        <Panel title="Vitals" bodyClassName="p-0">
          {vitalRows.length === 0 ? (
            <EmptyState variant="line" title="No vitals recorded yet. Nursing records them from the ward chart." />
          ) : (
            // A table from 860px of card, stacked readings on a tablet and a phone
            // (STACK_860, as VS), so no reading or flag sits behind a sideways
            // scroll. The recorder's name may wrap.
            <div className="@container">
              <Table role="table" className={VS.table}>
                <THead role="rowgroup" className={VS.head}>
                  <tr role="row">
                    <TH role="columnheader" className="w-[200px]">Recorded</TH>
                    <TH role="columnheader" className="w-[128px]">BP</TH>
                    <TH role="columnheader" className="w-[96px]">Pulse</TH>
                    <TH role="columnheader" className="w-[120px]">Temp</TH>
                    <TH role="columnheader" className="w-[120px]">SpO₂</TH>
                    <TH role="columnheader" className="w-[96px]">Weight</TH>
                    <TH role="columnheader">Recorded by</TH>
                  </tr>
                </THead>
                <TBody role="rowgroup" className={VS.body}>
                  {vitalRows.map((v) => (
                    <TR key={v.id} role="row" className={VS.row}>
                      <td role="cell" className={stackCell(VS, { full: true }, "tnum text-ink-2 @min-[860px]:whitespace-nowrap")}>
                        {fmtDateTime(v.recordedAt)}
                      </td>
                      <td role="cell" data-label="BP" className={stackCell(VS, { label: true }, "tnum font-medium")}>
                        {v.bp ?? "–"}
                      </td>
                      <td role="cell" data-label="Pulse" className={stackCell(VS, { label: true }, "tnum")}>
                        {v.pulse ?? "–"}
                      </td>
                      {/* D-45: Fever and Low SpO₂ as words, by Wave 3's one renderer for every vitals history. */}
                      <td role="cell" data-label="Temp" className={stackCell(VS, { label: true }, "tnum")}>
                        <HistoryReading value={v.temp} flag={tempFlag(v.temp)} />
                      </td>
                      <td role="cell" data-label="SpO₂" className={stackCell(VS, { label: true }, "tnum")}>
                        <HistoryReading value={v.spo2} flag={spo2Flag(v.spo2)} />
                      </td>
                      <td role="cell" data-label="Weight" className={stackCell(VS, { label: true }, "tnum text-ink-2")}>
                        {v.weight ?? "–"}
                      </td>
                      {/* No caption when stacked: the value already says "Recorded by …" (or "Recorder not recorded"). */}
                      <td role="cell" className={stackCell(VS, {}, "text-label text-ink-2")}>
                        {recordedByText(recorderName(recorders, v.recordedBy))}
                      </td>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </Panel>

        <div className={canMove ? "grid grid-cols-12 gap-stack" : undefined}>
          {canMove && (
            <Panel title="Move to Another Bed" className="col-span-12 xl:col-span-7" bodyClassName="px-gutter py-[16px]">
              <TransferBedForm
                admissionId={o.admissionId}
                fromBed={{ id: bed.id, bedNumber: bed.bedNumber, wardName: ward.name }}
                freeWards={freeWards}
                returnTo={`/beds/${bed.id}`}
              />
            </Panel>
          )}
          <Panel
            title="Bed Moves and Consultant Changes"
            note={<span className="tnum">{movements.length} this stay</span>}
            className={canMove ? "col-span-12 xl:col-span-5" : undefined}
            bodyClassName="p-0"
          >
            <StayMovementsList movements={movements} />
          </Panel>
        </div>

        <div className="grid grid-cols-12 gap-stack">
          <Panel title="Clinical Notes" className="col-span-12 xl:col-span-7" bodyClassName="p-0">
            {notes.length === 0 ? (
              <EmptyState
                variant="line"
                title={
                  <>
                    No clinical notes recorded yet. The consultant writes rounds from the doctor&rsquo;s
                    inpatient view.
                  </>
                }
              />
            ) : (
              // A table from 500px of card (STACK_500), at 1280 and 1440 too; stacked notes on a phone,
              // each fact on half the record (col-span-2) and the note across it.
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <tr role="row">
                      <TH role="columnheader">Recorded</TH>
                      <TH role="columnheader">Note</TH>
                      <TH role="columnheader">Author</TH>
                      <TH role="columnheader">Status</TH>
                    </tr>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {notes.map((n) => (
                      <TR key={n.id} role="row" className={S.row}>
                        <td
                          role="cell"
                          data-label="Recorded"
                          className={stackCell(S, { label: true }, "col-span-2 tnum text-ink-2 @min-[500px]:whitespace-nowrap")}
                        >
                          {fmtDateTime(n.createdAt)}
                        </td>
                        <td role="cell" className={stackCell(S, { full: true }, "font-medium")}>
                          {noteTitle(n.templateKey, o.department)}
                        </td>
                        {/* The note's own author. Never the consultant of record standing in. */}
                        <td role="cell" data-label="Author" className={stackCell(S, { label: true }, "col-span-2 text-ink-2")}>
                          {n.authorName ?? "Not recorded"}
                        </td>
                        <td role="cell" data-label="Status" className={stackCell(S, { label: true }, "col-span-2")}>
                          {n.signed ? (
                            <Badge tone="ok" dot>
                              Signed
                            </Badge>
                          ) : (
                            <Badge tone="warn" dot>
                              {n.enteredBy != null ? "Awaiting confirmation" : "Draft"}
                            </Badge>
                          )}
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </Panel>

          <Panel title="Nursing Notes" className="col-span-12 xl:col-span-5" bodyClassName="p-0">
            {nursingRows.length === 0 ? (
              <EmptyState
                variant="line"
                title="No nursing notes yet. They are entered shift by shift from the ward chart."
              />
            ) : (
              // A narrow side column: shift and time on one line, the note below
              // it, the way the ward chart reads (a table squeezed notes to one
              // word per line).
              <ul className="divide-y divide-line">
                {nursingRows.map((n) => (
                  <li key={n.id} className="px-gutter-sm py-[12px] sm:px-gutter">
                    <p className="flex flex-wrap items-baseline justify-between gap-x-[12px] gap-y-[2px]">
                      <span className="text-micro font-semibold uppercase tracking-[0.06em] text-ink-2">{n.shift}</span>
                      <span className="tnum text-caption text-ink-3">{fmtDateTime(n.recordedAt)}</span>
                    </p>
                    <p className="mt-[4px] text-body-sm text-ink">{n.note}</p>
                    <p className="mt-[4px] text-caption text-ink-3">
                      {recordedByText(recorderName(recorders, n.recordedBy))}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

/**
 * The heading of a housekeeping action on a free bed: a quiet icon tile, then
 * the words. The same tile as the surgery record's panel titles (28px, the
 * control radius, the neutral tone's ground from TONE_SOFT).
 */
function ActionHeading({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-[10px] text-card-title font-semibold text-ink">
      <span
        aria-hidden
        className={cn("flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-control border", TONE_SOFT.neutral)}
      >
        <Icon size={15} strokeWidth={2} />
      </span>
      {children}
    </h3>
  );
}

/** A free bed's state in words on the left, its one or two actions on the right (stacked on a phone). */
function StateRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-[16px] md:flex-row md:flex-wrap md:items-center md:justify-between">
      {children}
    </div>
  );
}
