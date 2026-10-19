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
import { BedDouble, CalendarClock, LogIn, Sparkles, Unlock, Wrench } from "lucide-react";
import { getTemplate } from "@/lib/templates";
import { dayOfStay, inr } from "@/lib/money";
import { fmtDateTime } from "@/lib/utils";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel, Stat } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { PatientHeader } from "@/components/patient-header";
import { BED_STATE_LABEL, BED_TONE, findBoardBed } from "../board-data";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { patientsInStay } from "@/lib/open-stay";
import { recordedByText, recorderName } from "@/lib/recorded-by";
import { recorderNames } from "@/lib/signers";
import { freeBedsByWard, stayMovements } from "@/lib/stay-movements";
import { StayMovementsList, TransferBedForm } from "@/components/stay-transfers";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/** A template key that predates a template file must not take the page down. */
function noteTitle(templateKey: string, department: string): string {
  try {
    return getTemplate(templateKey).title;
  } catch {
    return `${department} Clinical Note`;
  }
}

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
  const readOnlyNote = (
    <p className="text-[12.5px] text-ink-3">The front desk and ward nursing manage this bed.</p>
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
          breadcrumb={
            <Link href="/beds" className="hover:text-accent hover:underline">
              Bed Board
            </Link>
          }
          actions={
            <Link href="/beds" className={buttonVariants({ variant: "secondary", size: "md" })}>
              Back to Bed Board
            </Link>
          }
        />

        <Panel
          bodyClassName="px-[20px] py-[20px]"
          title={
            <span className="flex items-center gap-[10px]">
              <span className="text-[14px] font-semibold text-ink">Bed Status</span>
              <span
                className={`inline-flex items-center rounded-[6px] border px-[8px] py-[2px] text-[12px] font-semibold ${BED_TONE[bed.state]}`}
              >
                {BED_STATE_LABEL[bed.state]}
              </span>
              {since && <span className="text-[12.5px] text-ink-3">since {since}</span>}
            </span>
          }
        >
          {bed.state === "vacant" && !canReserve && !canMaintain && readOnlyNote}

          {bed.state === "vacant" && (canReserve || canMaintain) && (
            <div className="grid gap-[24px] lg:grid-cols-2">
              {canReserve && (
                <form action={reserveBed}>
                  <input type="hidden" name="bedId" value={bed.id} />
                  <h3 className="flex items-center gap-[8px] text-[13.5px] font-semibold text-ink">
                    <CalendarClock size={16} strokeWidth={1.75} className="text-ink-3" />
                    Reserve for an admission
                  </h3>
                  <p className="mt-[4px] text-[12.5px] leading-[18px] text-ink-3">
                    Hold this bed for a patient a consultant has advised admission for, while they are
                    on their way to the ward. Nobody else can be admitted into it.
                  </p>
                  {requests.length === 0 ? (
                    <p className="mt-[12px] rounded-[8px] border border-dashed border-line px-[12px] py-[10px] text-[12.5px] text-ink-3">
                      {advised.length > 0
                        ? "The waiting requests are for patients already admitted on another visit. A patient holds one bed at a time, so none can be given a bed until that stay is discharged."
                        : "No admission requests are waiting. Requests appear when a consultant advises admission."}
                    </p>
                  ) : (
                    <div className="mt-[12px] flex flex-wrap items-end gap-[8px]">
                      <label className="min-w-[240px] flex-1">
                        <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">Patient</span>
                        <Select name="encounterId" required defaultValue={String(requests[0].encounterId)}>
                          {requests.map((r) => (
                            <option key={r.encounterId} value={r.encounterId}>
                              {r.patientName} ({r.uhid}) · {r.department}, {r.consultantName}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <SubmitButton variant="outline">
                        <CalendarClock size={15} strokeWidth={2} />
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
                      ? "border-t border-line pt-[20px] lg:border-l lg:border-t-0 lg:pl-[24px] lg:pt-0"
                      : undefined
                  }
                >
                  <input type="hidden" name="bedId" value={bed.id} />
                  <h3 className="flex items-center gap-[8px] text-[13.5px] font-semibold text-ink">
                    <Wrench size={16} strokeWidth={1.75} className="text-ink-3" />
                    Take out of service
                  </h3>
                  <p className="mt-[4px] text-[12.5px] leading-[18px] text-ink-3">
                    The bed stays on the board, hatched, and cannot be allocated until it is returned
                    to service.
                  </p>
                  <div className="mt-[12px] flex flex-wrap items-end gap-[8px]">
                    <label className="min-w-[220px] flex-1">
                      <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">Reason</span>
                      <Select name="reason" required defaultValue={MAINTENANCE_REASONS[0]}>
                        {MAINTENANCE_REASONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </Select>
                    </label>
                    <SubmitButton variant="secondary">
                      <Wrench size={15} strokeWidth={2} />
                      Send to Maintenance
                    </SubmitButton>
                  </div>
                </form>
              )}
            </div>
          )}

          {bed.state === "reserved" && (
            <div className="flex flex-wrap items-center justify-between gap-[16px]">
              <p className="text-[13.5px] leading-[20px] text-ink-2">
                Held for{" "}
                {bed.reservedFor ? (
                  <Link href={`/patients/${bed.reservedFor.patientId}`} className="font-semibold text-ink hover:text-accent">
                    {bed.reservedFor.patientName}
                  </Link>
                ) : (
                  "an admission request"
                )}
                {bed.reservedFor && <span className="text-ink-3"> ({bed.reservedFor.uhid})</span>}. Only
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
                      <LogIn size={15} strokeWidth={2} />
                      Admit Now
                    </Link>
                  )}
                  {canRelease && (
                    <form action={releaseBed}>
                      <input type="hidden" name="bedId" value={bed.id} />
                      <SubmitButton variant="secondary">
                        <Unlock size={15} strokeWidth={2} />
                        Release Reservation
                      </SubmitButton>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {bed.state === "cleaning" && (
            <div className="flex flex-wrap items-center justify-between gap-[16px]">
              <p className="text-[13.5px] leading-[20px] text-ink-2">
                The last patient has left this bed (discharged or moved to another bed). Housekeeping
                marks it ready once it has been cleaned and made up; until then it cannot be allocated.
              </p>
              {canClean ? (
                <form action={markBedClean}>
                  <input type="hidden" name="bedId" value={bed.id} />
                  <SubmitButton>
                    <Sparkles size={15} strokeWidth={2} />
                    Mark Clean &amp; Ready
                  </SubmitButton>
                </form>
              ) : (
                readOnlyNote
              )}
            </div>
          )}

          {bed.state === "maintenance" && (
            <div className="flex flex-wrap items-center justify-between gap-[16px]">
              <p className="text-[13.5px] leading-[20px] text-ink-2">
                Out of service: <span className="font-semibold text-ink">{bed.note ?? "reason not recorded"}</span>.
              </p>
              {canReturn ? (
                <form action={returnBedToService}>
                  <input type="hidden" name="bedId" value={bed.id} />
                  <SubmitButton>
                    <BedDouble size={15} strokeWidth={2} />
                    Return to Service
                  </SubmitButton>
                </form>
              ) : (
                readOnlyNote
              )}
            </div>
          )}
        </Panel>

        {bed.state === "vacant" && canOpenAdmissions && (
          <p className="mt-[12px] text-[12.5px] text-ink-3">
            To admit someone now, open{" "}
            <Link href="/admissions" className="font-medium text-accent hover:underline">
              Admission Requests
            </Link>{" "}
            and choose this bed on the board.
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
        authorName: appUser.name,
      })
      .from(clinicalNote)
      .leftJoin(appUser, eq(appUser.id, clinicalNote.authoredBy))
      .where(eq(clinicalNote.encounterId, o.encounterId))
      .orderBy(desc(clinicalNote.createdAt));

  const vitalRows = await db
      .select()
      .from(vitals)
      .where(eq(vitals.encounterId, o.encounterId))
      .orderBy(desc(vitals.recordedAt));

  const nursingRows = await db
      .select()
      .from(nursingNote)
      .where(eq(nursingNote.admissionId, o.admissionId))
      .orderBy(desc(nursingNote.recordedAt));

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
      <PageHeader
        title={`${ward.name} · ${bed.bedNumber}`}
        subtitle={`${ward.roomType} · ${inr(ward.dailyRate)} per day · Day ${day} of stay`}
        breadcrumb={
          <Link href="/beds" className="hover:text-accent hover:underline">
            Bed Board
          </Link>
        }
        actions={
          <>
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
          <div className="flex items-center gap-2">
            {bed.state === "discharge_pending" && (
              <Badge tone="warn">{BED_STATE_LABEL.discharge_pending}</Badge>
            )}
            <Badge tone="info">Day {day}</Badge>
            <StatusBadge status={o.encounterStatus} />
          </div>
        }
      />

      <Panel title="Stay Details" className="mb-4">
        <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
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

      <div className={canMove ? "mb-4 grid grid-cols-12 gap-4" : "mb-4"}>
        {canMove && (
          <Panel title="Move to Another Bed" className="col-span-12 xl:col-span-7" bodyClassName="px-[20px] py-[16px]">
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
          actions={<span className="text-[11px] tnum text-ink-3">{movements.length} this stay</span>}
          className={canMove ? "col-span-12 xl:col-span-5" : undefined}
          bodyClassName="p-0"
        >
          <StayMovementsList movements={movements} />
        </Panel>
      </div>

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 xl:col-span-7">
          <Panel title="Clinical Notes" bodyClassName="p-0">
            {notes.length === 0 ? (
              <RowNote>
                No clinical notes recorded yet. The consultant writes rounds from the doctor&rsquo;s
                inpatient view.
              </RowNote>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Recorded</TH>
                    <TH>Note</TH>
                    <TH>Author</TH>
                    <TH>Status</TH>
                  </TR>
                </THead>
                <TBody>
                  {notes.map((n) => (
                    <TR key={n.id}>
                      <TD className="tnum whitespace-nowrap text-ink-2">
                        {fmtDateTime(n.createdAt)}
                      </TD>
                      <TD>{noteTitle(n.templateKey, o.department)}</TD>
                      {/* The note's own author. Never the consultant of record standing in. */}
                      <TD className="text-ink-2">{n.authorName ?? "Not recorded"}</TD>
                      <TD>
                        {n.signed ? (
                          <Badge tone="ok">Signed</Badge>
                        ) : (
                          <Badge tone="warn">Draft</Badge>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        </div>

        <div className="col-span-12 space-y-4 xl:col-span-5">
          <Panel title="Vitals" bodyClassName="p-0">
            {vitalRows.length === 0 ? (
              <RowNote>No vitals recorded yet. Nursing records them from the ward chart.</RowNote>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Recorded</TH>
                    <TH>BP</TH>
                    <TH>Pulse</TH>
                    <TH>Temp</TH>
                    <TH>SpO₂</TH>
                    <TH>Weight</TH>
                    <TH>Recorded by</TH>
                  </TR>
                </THead>
                <TBody>
                  {vitalRows.map((v) => (
                    <TR key={v.id}>
                      <TD className="tnum whitespace-nowrap text-ink-2">
                        {fmtDateTime(v.recordedAt)}
                      </TD>
                      <TD className="tnum">{v.bp ?? "–"}</TD>
                      <TD className="tnum">{v.pulse ?? "–"}</TD>
                      <TD className="tnum">{v.temp ?? "–"}</TD>
                      <TD className="tnum">{v.spo2 ?? "–"}</TD>
                      <TD className="tnum">{v.weight ?? "–"}</TD>
                      <TD className="whitespace-nowrap text-[12px] text-ink-2">
                        {recordedByText(recorderName(recorders, v.recordedBy))}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>

          <Panel title="Nursing Notes" bodyClassName="p-0">
            {nursingRows.length === 0 ? (
              <RowNote>
                No nursing notes yet. They are entered shift by shift from the ward chart.
              </RowNote>
            ) : (
              // A narrow side column: shift and time on one line, the note below
              // it, the way the ward chart reads (a table squeezed notes to one
              // word per line).
              <ul className="divide-y divide-line">
                {nursingRows.map((n) => (
                  <li key={n.id} className="px-[20px] py-[12px]">
                    <p className="flex flex-wrap items-baseline justify-between gap-x-[12px] text-[11.5px]">
                      <span className="font-semibold uppercase tracking-[0.05em] text-ink-2">{n.shift}</span>
                      <span className="tnum text-ink-3">{fmtDateTime(n.recordedAt)}</span>
                    </p>
                    <p className="mt-[4px] text-[13px] leading-[19px] text-ink">{n.note}</p>
                    <p className="mt-[4px] text-[11.5px] text-ink-3">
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

function RowNote({ children }: { children: React.ReactNode }) {
  return <p className="px-3 py-3 text-[12px] leading-snug text-ink-3">{children}</p>;
}
