import { asc, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, Lock, Printer } from "lucide-react";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  clinicalNote,
  consultant,
  encounter,
  labOrder,
  nursingNote,
  patient,
  prescription,
  service,
  vitals,
  ward, first } from "@/lib/db";
import { encounterNoteTemplate, noteSpecialtySection } from "@/lib/specialties";
import { findTemplate } from "@/lib/templates";
import { dayOfStay, inr } from "@/lib/money";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { TemplateForm, type ChartReference } from "@/components/template-form";
import { NoteDraftKeeper, NoteDraftSpent } from "@/components/note-draft-keeper";
import { TemplateView } from "@/components/template-view";
import { NoteAddenda } from "@/components/note-addenda";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldGrid, Select } from "@/components/ui/field";
import { PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { addLabOrder, dischargePatient, saveRoundNote } from "@/app/actions/clinical";
import {
  DISCHARGE_TEMPLATE,
  DISCHARGE_TEMPLATE_KEY,
  DISCHARGE_TYPES,
  findNoteDiagnosis,
  noteMode,
  rxLine,
} from "../../_lib/notes";
import { VitalsInstrument, latestByEncounter, vitalsTakenAt } from "../../_lib/vitals";
import {
  Figure,
  FigureDivider,
  NoteActionBar,
  NoteBands,
  NoteReadBands,
  PadEmpty,
  PadList,
  PadRow,
  RaiseBlock,
  SigToken,
} from "../../_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function InpatientChartPage({
  params,
}: {
  params: Promise<{ admissionId: string }>;
}) {
  const user = await requirePageAccess();
  const { admissionId } = await params;
  const id = Number(admissionId);

  const row = await db
      .select()
      .from(admission)
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(admission.id, id)).then(first);
  if (!row) notFound();

  const adm = row.admission;
  const enc = row.encounter;
  const pt = row.patient;
  const doc = row.consultant;

  // Most recent occupancy — the bed they are in now, or the one they were
  // discharged from once it has been released back to the ward.
  const place = await db
      .select({ bedNumber: bed.bedNumber, wardName: ward.name, dailyRate: ward.dailyRate })
      .from(bedOccupancy)
      .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .where(eq(bedOccupancy.admissionId, id))
      .orderBy(desc(bedOccupancy.fromTs)).then(first);

  const notes = await db
      .select()
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, enc.id))
      .orderBy(asc(clinicalNote.createdAt));

  // The template this stay's notes are written in: the one its first note used,
  // else the specialty's current one. New round notes follow it.
  const template = await encounterNoteTemplate(enc, notes);
  // The specialty's own fields, asked for after the round sections.
  const specialtySection = adm.dischargedAt ? null : await noteSpecialtySection(enc.department);

  const vitalRows = await db
      .select()
      .from(vitals)
      .where(eq(vitals.encounterId, enc.id))
      .orderBy(desc(vitals.recordedAt));
  const latestVitals = latestByEncounter(vitalRows).get(enc.id);

  const nursing = await db
      .select()
      .from(nursingNote)
      .where(eq(nursingNote.admissionId, id))
      .orderBy(desc(nursingNote.recordedAt));

  const labs = await db
      .select()
      .from(labOrder)
      .where(eq(labOrder.encounterId, enc.id))
      .orderBy(asc(labOrder.orderedAt));

  const rxs = await db
      .select()
      .from(prescription)
      .where(eq(prescription.encounterId, enc.id))
      .orderBy(asc(prescription.orderedAt));

  const labServices = await db
      .select()
      .from(service)
      .where(eq(service.category, "Laboratory"))
      .orderBy(asc(service.name));

  const here = `/doctor/inpatients/${id}`;
  const discharged = adm.dischargedAt !== null;
  const stay = dayOfStay(adm.admittedAt, adm.dischargedAt ?? new Date());
  const labTotal = labs.reduce((s, l) => s + l.rate, 0);

  // What is already on the chart is shown beside the discharge summary's
  // diagnosis and medication for reference. It goes into the summary only when
  // the doctor copies it (owner decision: no diagnosis is ever pre-filled; a
  // provisional diagnosis or an inpatient-only drug must not reach the signed
  // summary unless the doctor chose it).
  const consultNote = notes.find(
    (n) => n.templateKey === template.key && noteMode(template, n.payload) === "consult"
  );
  const dx = consultNote
    ? findNoteDiagnosis(template, consultNote.payload, "consult")
    : null;
  const dischargeFromChart: Record<string, ChartReference> = {};
  if (dx) dischargeFromChart.diagnosis = { source: `${dx.label}, consultation note`, text: dx.value };
  if (rxs.length) {
    dischargeFromChart.discharge_medication = {
      source: "Prescriptions on this encounter, inpatient orders included",
      text: rxs.map(rxLine).join("\n"),
    };
  }
  // Drafts are per user (see NoteDraftKeeper).
  const roundDraftKey = `round-${user.id}-${adm.id}`;
  const dischargeDraftKey = `discharge-${user.id}-${adm.id}`;

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link
            href="/doctor/inpatients"
            className="inline-flex items-center gap-1 hover:text-accent"
          >
            <ArrowLeft size={12} />
            My Inpatients
          </Link>
        }
        title="Inpatient Chart"
        subtitle={`${place?.wardName ?? "Bed not allotted"}${place ? ` · Bed ${place.bedNumber}` : ""} · Day ${stay} of stay · ${doc.name}`}
        actions={
          discharged && (
            <Link
              href={`/print/discharge-summary/${enc.id}`}
              className={buttonVariants({ variant: "secondary", size: "md" })}
            >
              <Printer size={14} />
              Print Discharge Summary
            </Link>
          )
        }
      />

      <PatientHeader patient={pt} right={<StatusBadge status={enc.status} />} />

      {/* ── Stay context. Figures first, the facts that carry them after. ── */}
      <StatStrip>
        <Figure label="Day of stay" value={`Day ${stay}`} hint={fmtDate(adm.admittedAt)} />
        <Figure
          label="Bed"
          value={place?.bedNumber ?? "–"}
          hint={place?.wardName ?? "Not allotted"}
        />
        <Figure
          label="Advance paid"
          value={inr(adm.advanceAmount)}
          hint={place ? `${inr(place.dailyRate)} room rent / day` : undefined}
        />
        <Figure label="Notes signed" value={notes.length} hint="on this encounter" />
        <Figure
          label="Investigations"
          value={labs.length}
          hint={labs.length ? inr(labTotal) : "none raised"}
        />
        <FigureDivider />
        <Stat label="Admitted" value={fmtDateTime(adm.admittedAt)} />
        <Stat label="Admission type" value={adm.admissionType} />
        <Stat label="Consultant" value={`${doc.name} · ${enc.department}`} />
        <Stat
          label="Attendant"
          value={
            adm.attendantName
              ? `${adm.attendantName}${adm.attendantPhone ? ` · ${adm.attendantPhone}` : ""}`
              : "–"
          }
        />
        {discharged && (
          <Stat
            label="Discharged"
            value={`${fmtDateTime(adm.dischargedAt)} · ${adm.dischargeType ?? ""}`}
          />
        )}
      </StatStrip>

      <div className="grid grid-cols-12 gap-4">
        {/* ── Chart ─────────────────────────────────────────────────────── */}
        <div className="col-span-12 xl:col-span-7 space-y-4">
          <Panel
            title="Clinical Notes"
            actions={
              <span className="text-[11px] tnum text-ink-3">
                {notes.length} signed on this encounter
              </span>
            }
            bodyClassName="p-0"
          >
            {notes.length === 0 ? (
              <PadEmpty>
                No notes signed on this encounter yet. The first ward round note below starts the
                chart.
              </PadEmpty>
            ) : (
              notes.map((n) => {
                const isDischarge = n.templateKey === DISCHARGE_TEMPLATE_KEY;
                // Every saved note reads in the template it was written with.
                const t = isDischarge ? DISCHARGE_TEMPLATE : (findTemplate(n.templateKey) ?? template);
                const mode = isDischarge ? "consult" : noteMode(t, n.payload);
                const heading = isDischarge
                  ? "Discharge Summary"
                  : mode === "round"
                    ? "Ward Round Note"
                    : t.title;
                return (
                  <article key={n.id} className="border-t border-line first:border-t-0">
                    <header className="flex flex-wrap items-baseline justify-between gap-2 px-3.5 py-2">
                      <h3 className="text-[13px] font-semibold tracking-[-0.005em] text-ink">
                        {heading}
                      </h3>
                      <span className="flex items-center gap-2 text-[11px] tnum text-ink-3">
                        {fmtDateTime(n.createdAt)}
                        {n.signed && (
                          <Badge tone="ok" dot>
                            Signed
                          </Badge>
                        )}
                      </span>
                    </header>
                    <NoteReadBands>
                      <TemplateView template={t} payload={n.payload} mode={mode} dense />
                    </NoteReadBands>
                    {n.signed && <NoteAddenda noteId={n.id} returnTo={`/doctor/inpatients/${adm.id}`} />}
                  </article>
                );
              })
            )}
          </Panel>

          {!discharged && (
            <>
              <Panel
                title="Ward Round Note"
                actions={
                  <span className="text-[11px] text-ink-3">
                    Day {stay} · {fmtDate(new Date())}
                  </span>
                }
                bodyClassName="p-0"
              >
                <form action={saveRoundNote}>
                  <input type="hidden" name="admissionId" value={adm.id} />
                  <input type="hidden" name="templateKey" value={template.key} />
                  {/* Keeps the round note through an order raised meanwhile or a
                      refused save; the note count retires it once saved. */}
                  <NoteDraftKeeper draftKey={roundDraftKey} version={notes.length} />
                  <NoteBands>
                    <TemplateForm template={template} mode="round" specialty={specialtySection} />
                  </NoteBands>
                  <NoteActionBar
                    note={
                      <>
                        <Lock size={12} className="shrink-0" />
                        Saved as a fresh signed entry. Earlier notes are never overwritten.
                      </>
                    }
                  >
                    <Button type="submit">Save Round Note</Button>
                  </NoteActionBar>
                </form>
              </Panel>

              <Panel
                title="Discharge"
                actions={
                  <Badge tone="warn" dot>
                    Releases {place ? `bed ${place.bedNumber}` : "the bed"}
                  </Badge>
                }
                bodyClassName="p-0"
              >
                <form action={dischargePatient}>
                  <input type="hidden" name="admissionId" value={adm.id} />
                  {/* Keeps the summary through an order raised meanwhile or a refused discharge. */}
                  <NoteDraftKeeper draftKey={dischargeDraftKey} />
                  <div className="border-b border-line px-3.5 py-3">
                    <FieldGrid>
                      <Field label="Discharge Type" span={5} required>
                        <Select name="dischargeType" defaultValue="" required>
                          <option value="" disabled>
                            Select…
                          </option>
                          {DISCHARGE_TYPES.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </FieldGrid>
                  </div>
                  <NoteBands>
                    <TemplateForm template={DISCHARGE_TEMPLATE} fromChart={dischargeFromChart} />
                  </NoteBands>
                  <NoteActionBar
                    note={
                      <>
                        <Lock size={12} className="shrink-0" />
                        Completing discharge releases {place ? `bed ${place.bedNumber}` : "the bed"}
                        {" "}and closes the encounter for billing.
                      </>
                    }
                  >
                    <Button type="submit" size="lg">
                      <Printer size={14} />
                      Complete Discharge &amp; Print Summary
                    </Button>
                  </NoteActionBar>
                </form>
              </Panel>
            </>
          )}

          {discharged && (
            <Panel title="Discharged" bodyClassName="p-0">
              <NoteDraftSpent draftKey={roundDraftKey} />
              <NoteDraftSpent draftKey={dischargeDraftKey} />
              <div className="flex flex-wrap items-center gap-x-8 gap-y-3 px-3.5 py-3">
                <Figure
                  label="Length of stay"
                  value={`${stay} day${stay === 1 ? "" : "s"}`}
                  hint={`${fmtDate(adm.admittedAt)} to ${fmtDate(adm.dischargedAt)}`}
                />
                <Figure label="Notes on chart" value={notes.length} hint="all signed" />
                <Figure
                  label="Investigations"
                  value={labs.length}
                  hint={labs.length ? inr(labTotal) : "none raised"}
                />
                <Stat label="Discharge type" value={adm.dischargeType ?? "–"} />
              </div>
              <NoteActionBar
                sticky={false}
                note={
                  <>
                    <CheckCircle2 size={13} className="shrink-0 text-ok" />
                    Discharged {fmtDateTime(adm.dischargedAt)} · the bed is back on the board and
                    the encounter is with billing.
                  </>
                }
              >
                <Link
                  href={`/print/discharge-summary/${enc.id}`}
                  className={buttonVariants({ variant: "primary", size: "md" })}
                >
                  <Printer size={14} />
                  Print Discharge Summary
                </Link>
              </NoteActionBar>
            </Panel>
          )}
        </div>

        {/* ── Ward observations and orders ──────────────────────────────── */}
        <div className="col-span-12 xl:col-span-5 space-y-4">
          <Panel
            title="Vitals"
            actions={
              <span className="text-[11px] tnum text-ink-3">{vitalsTakenAt(latestVitals)}</span>
            }
            bodyClassName="p-0"
          >
            <VitalsInstrument
              v={latestVitals}
              compact
              empty="Nothing recorded on this admission yet. Nursing charts vitals from the ward."
            />
            {vitalRows.length > 1 && (
              <div className="border-t border-line">
                <Table>
                  <THead>
                    <TR>
                      <TH className="w-[132px]">Recorded</TH>
                      <TH>BP</TH>
                      <TH className="w-[56px]">Pulse</TH>
                      <TH className="w-[58px]">Temp</TH>
                      <TH className="w-[56px]">SpO₂</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {vitalRows.slice(0, 8).map((v) => (
                      <TR key={v.id}>
                        <TD className="tnum whitespace-nowrap text-ink-2">
                          {fmtDate(v.recordedAt)}, {fmtTime(v.recordedAt)}
                        </TD>
                        <TD className="tnum">{v.bp ?? "–"}</TD>
                        <TD className="tnum">{v.pulse ?? "–"}</TD>
                        <TD className="tnum">{v.temp ?? "–"}</TD>
                        <TD className="tnum">{v.spo2 ?? "–"}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </Panel>

          <Panel
            title="Nursing Notes"
            actions={
              <span className="text-[11px] tnum text-ink-3">
                {nursing.length} {nursing.length === 1 ? "entry" : "entries"}
              </span>
            }
            bodyClassName="p-0"
          >
            {nursing.length === 0 ? (
              <PadEmpty>No nursing entries recorded on this admission yet.</PadEmpty>
            ) : (
              <ul className="divide-y divide-line">
                {nursing.map((n) => (
                  <li key={n.id} className="px-3.5 py-2">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="microlabel">{n.shift}</span>
                      <span className="text-[11px] tnum text-ink-3">
                        {fmtDateTime(n.recordedAt)}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[12px] leading-snug text-ink">
                      {n.note}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            title="Lab Orders"
            actions={
              labs.length > 0 && (
                <span className="text-[11px] tnum text-ink-3">
                  {labs.length} raised · {inr(labTotal)}
                </span>
              )
            }
            bodyClassName="p-0"
          >
            {labs.length > 0 ? (
              <PadList>
                {labs.map((l, i) => (
                  <PadRow key={l.id} index={i + 1}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-medium leading-snug text-ink">
                        {l.testName}
                      </span>
                      <span className="shrink-0 text-[12.5px] tnum text-ink">{inr(l.rate)}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] tnum text-ink-3">
                      Raised {fmtDate(l.orderedAt)}
                    </p>
                  </PadRow>
                ))}
              </PadList>
            ) : (
              <PadEmpty>No investigations raised on this admission yet.</PadEmpty>
            )}

            {!discharged && (
              <form key={`lab-${labs.length}`} action={addLabOrder}>
                <input type="hidden" name="encounterId" value={enc.id} />
                <input type="hidden" name="returnTo" value={here} />
                <RaiseBlock title="Raise an investigation">
                  <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <Select name="serviceId" defaultValue="" required aria-label="Investigation">
                        <option value="" disabled>
                          Select a test…
                        </option>
                        {labServices.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} · {inr(s.rate)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Button type="submit" variant="secondary">
                      Add
                    </Button>
                  </div>
                </RaiseBlock>
              </form>
            )}
          </Panel>

          <Panel
            title="Current Medication"
            actions={
              rxs.length > 0 && (
                <span className="text-[11px] tnum text-ink-3">
                  {rxs.length} drug{rxs.length === 1 ? "" : "s"}
                </span>
              )
            }
            bodyClassName="p-0"
          >
            {rxs.length > 0 ? (
              <PadList>
                {rxs.map((r, i) => (
                  <PadRow key={r.id} index={i + 1}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-medium leading-snug text-ink">
                        {r.drugName}
                      </span>
                      <span className="microlabel shrink-0 tnum">Qty {r.quantity}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-2">
                      <span className="tnum">{r.dose}</span>
                      <SigToken>{r.frequency}</SigToken>
                      <span className="text-ink-3">for {r.duration}</span>
                    </div>
                  </PadRow>
                ))}
              </PadList>
            ) : (
              <PadEmpty>
                Nothing prescribed on this encounter. Prescribe from the consultation screen.
              </PadEmpty>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
