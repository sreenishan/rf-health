import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { appUser, clinicalNote, db, nursingNote, patient, vitals } from "@/lib/db";
import { getTemplate } from "@/lib/templates";
import { dayOfStay, inr } from "@/lib/money";
import { fmtDateTime } from "@/lib/utils";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, Stat } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { PatientHeader } from "@/components/patient-header";
import { BED_STATE_LABEL, findBoardBed } from "../board-data";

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
  const { bedId: raw } = await params;
  const bedId = Number(raw);
  if (!Number.isInteger(bedId)) notFound();

  const found = findBoardBed(bedId);
  if (!found) notFound();

  const { ward, bed } = found;
  const o = bed.occupant;

  // ── Vacant bed ─────────────────────────────────────────────────────────
  if (!o) {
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
        />
        <Panel bodyClassName="p-0">
          <EmptyState
            title="This bed is vacant"
            message={`${bed.bedNumber} is free and available for allocation. Once a patient is admitted into it, their ward record (attendant details, advance, notes and vitals) appears on this page.`}
            action={
              <div className="flex items-center gap-2">
                <Link
                  href="/admissions"
                  className={buttonVariants({ variant: "primary", size: "md" })}
                >
                  Admission Requests
                </Link>
                <Link
                  href="/beds"
                  className={buttonVariants({ variant: "secondary", size: "md" })}
                >
                  Back to Bed Board
                </Link>
              </div>
            }
          />
        </Panel>
      </>
    );
  }

  // ── Occupied bed ───────────────────────────────────────────────────────
  const pt = db.select().from(patient).where(eq(patient.id, o.patientId)).all()[0];
  if (!pt) notFound();

  const notes = db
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
    .orderBy(desc(clinicalNote.createdAt))
    .all();

  const vitalRows = db
    .select()
    .from(vitals)
    .where(eq(vitals.encounterId, o.encounterId))
    .orderBy(desc(vitals.recordedAt))
    .all();

  const nursingRows = db
    .select()
    .from(nursingNote)
    .where(eq(nursingNote.admissionId, o.admissionId))
    .orderBy(desc(nursingNote.recordedAt))
    .all();

  const day = dayOfStay(o.admittedAt);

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
            <Link
              href={`/nurse/inpatients/${o.admissionId}`}
              className={buttonVariants({ variant: "secondary", size: "md" })}
            >
              Nurse Ward Chart
            </Link>
            <Link
              href={`/doctor/inpatients/${o.admissionId}`}
              className={buttonVariants({ variant: "primary", size: "md" })}
            >
              Doctor&rsquo;s View
            </Link>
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
                      <TD className="text-ink-2">{n.authorName ?? o.consultantName}</TD>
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
              <Table>
                <THead>
                  <TR>
                    <TH>Recorded</TH>
                    <TH>Shift</TH>
                    <TH>Note</TH>
                  </TR>
                </THead>
                <TBody>
                  {nursingRows.map((n) => (
                    <TR key={n.id}>
                      <TD className="tnum whitespace-nowrap text-ink-2">
                        {fmtDateTime(n.recordedAt)}
                      </TD>
                      <TD className="whitespace-nowrap">{n.shift}</TD>
                      <TD className="leading-snug">{n.note}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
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
