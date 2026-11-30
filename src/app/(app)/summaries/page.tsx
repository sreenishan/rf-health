import Link from "next/link";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { ClipboardCheck } from "lucide-react";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  clinicalNote,
  consultant,
  dischargeSummary,
  encounter,
  patient,
  ward,
} from "@/lib/db";
import { requirePageAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { DISCHARGE_TEMPLATE_KEY } from "@/lib/templates";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { SUMMARY_FILTERS, SUMMARY_STATUS_LABEL, isSummaryFilter, type SummaryFilter } from "@/lib/discharge";
import { PageHeader, Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, FieldGrid, Select } from "@/components/ui/field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { PatientCell } from "@/components/patient-cell";
import { SummaryStatusBadge } from "./_lib/summary-ui";

export const dynamic = "force-dynamic";

const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);

/** Discharged stays older than this are left off the list (the patient record keeps every summary). */
const DISCHARGED_WITHIN_DAYS = 90;
const ROW_LIMIT = 300;

/**
 * Summaries (hospital feedback step 3, owner decision of 17 Nov 2026): every
 * stay's discharge summary, current inpatients first, then the stays
 * discharged in the last 90 days, newest first. Filtered by ward (where the
 * patient is, or was at discharge), treating consultant and summary status
 * (Not started, Draft, Signed, Printed). Doctors, medical records and the
 * administrator (NAV_BY_ROLE); a doctor writes and signs from a row, the
 * others read and print. The filters are a plain GET form: nothing in them
 * identifies a patient.
 */
export default async function SummariesPage({
  searchParams,
}: {
  searchParams: Promise<{ ward?: string; consultant?: string; status?: string }>;
}) {
  const user = await requirePageAccess();
  const q = await searchParams;
  const wardId = Number(q.ward) || null;
  const consultantId = Number(q.consultant) || null;
  const status: SummaryFilter | null = isSummaryFilter(q.status) ? q.status : null;

  const since = new Date(Date.now() - DISCHARGED_WITHIN_DAYS * 24 * 60 * 60 * 1000);
  const stays = await db
    .select({
      admissionId: admission.id,
      encounterId: encounter.id,
      admittedAt: admission.admittedAt,
      dischargedAt: admission.dischargedAt,
      department: encounter.department,
      consultantId: consultant.id,
      consultantName: consultant.name,
      patientName: patient.name,
      uhid: patient.uhid,
      age: patient.age,
      sex: patient.sex,
      summaryStatus: dischargeSummary.status,
      summaryUpdatedAt: dischargeSummary.updatedAt,
    })
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
    .leftJoin(dischargeSummary, eq(dischargeSummary.admissionId, admission.id))
    .where(or(isNull(admission.dischargedAt), gte(admission.dischargedAt, since)))
    .orderBy(sql`${admission.dischargedAt} is not null`, desc(admission.dischargedAt), desc(admission.admittedAt), desc(admission.id));

  const ids = stays.map((s) => s.admissionId);
  // Where each patient is, or was at discharge: the stay's latest occupancy.
  const places = ids.length
    ? await db
        .select({ admissionId: bedOccupancy.admissionId, wardId: ward.id, wardName: ward.name, bedNumber: bed.bedNumber })
        .from(bedOccupancy)
        .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
        .innerJoin(ward, eq(ward.id, bed.wardId))
        .where(inArray(bedOccupancy.admissionId, ids))
        .orderBy(asc(bedOccupancy.fromTs), asc(bedOccupancy.id))
    : [];
  const placeOf = new Map(places.map((p) => [p.admissionId, p]));
  // Stays discharged before 0023 keep their summary as a signed clinical note.
  const legacyEncounters = new Set(
    (stays.some((s) => !s.summaryStatus && s.dischargedAt)
      ? await db
          .selectDistinct({ id: clinicalNote.encounterId })
          .from(clinicalNote)
          .where(
            and(
              eq(clinicalNote.templateKey, DISCHARGE_TEMPLATE_KEY),
              inArray(
                clinicalNote.encounterId,
                stays.filter((s) => !s.summaryStatus && s.dischargedAt).map((s) => s.encounterId)
              )
            )
          )
      : []
    ).map((r) => r.id)
  );
  const statusOf = (s: (typeof stays)[number]): SummaryFilter =>
    s.summaryStatus ?? (legacyEncounters.has(s.encounterId) ? "signed" : "not_started");

  const [wards, consultants] = await Promise.all([
    db.select({ id: ward.id, name: ward.name }).from(ward).orderBy(asc(ward.name)),
    db.select({ id: consultant.id, name: consultant.name }).from(consultant).orderBy(asc(consultant.name)),
  ]);

  const rows = stays
    .filter((s) => !wardId || placeOf.get(s.admissionId)?.wardId === wardId)
    .filter((s) => !consultantId || s.consultantId === consultantId)
    .filter((s) => !status || statusOf(s) === status);
  const shown = rows.slice(0, ROW_LIMIT);
  const inpatients = stays.filter((s) => !s.dischargedAt).length;
  const filtered = !!(wardId || consultantId || status);
  const ipdPrints = canAccess(user.role, "/print/ipd-summary/1");

  return (
    <>
      <PageHeader
        title="Summaries"
        subtitle={`${inpatients} current inpatient${inpatients === 1 ? "" : "s"} · stays discharged in the last ${DISCHARGED_WITHIN_DAYS} days`}
      />

      <Panel className="mb-[20px]" bodyClassName="px-gutter py-[14px]">
        <form method="get" action="/summaries">
          <FieldGrid>
            <Field label="Ward" span={4}>
              <Select name="ward" defaultValue={wardId ? String(wardId) : ""}>
                <option value="">All wards</option>
                {wards.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Consultant" span={4}>
              <Select name="consultant" defaultValue={consultantId ? String(consultantId) : ""}>
                <option value="">All consultants</option>
                {consultants.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Summary Status" span={4}>
              <Select name="status" defaultValue={status ?? ""}>
                <option value="">Any status</option>
                {SUMMARY_FILTERS.map((f) => (
                  <option key={f} value={f}>
                    {SUMMARY_STATUS_LABEL[f]}
                  </option>
                ))}
              </Select>
            </Field>
          </FieldGrid>
          <div className="mt-[12px] flex flex-wrap justify-end gap-[8px]">
            {filtered && (
              <Link href="/summaries" className={buttonVariants({ variant: "secondary" })}>
                Clear Filters
              </Link>
            )}
            <Button type="submit" variant="primary">
              Apply Filters
            </Button>
          </div>
        </form>
      </Panel>

      <Panel bodyClassName="p-0">
        {shown.length === 0 ? (
          <EmptyState
            icon={<ClipboardCheck strokeWidth={1.75} />}
            title={filtered ? "No stays match these filters" : "No inpatient stays"}
            message={
              filtered
                ? "Change or clear the filters to see more stays."
                : "Discharge summaries are listed here once a patient is admitted."
            }
            action={
              filtered ? (
                <Link href="/summaries" className={buttonVariants({ variant: "secondary" })}>
                  Clear Filters
                </Link>
              ) : undefined
            }
          />
        ) : (
          <div className="@container">
            <Table role="table" aria-label="Discharge summaries" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <tr role="row">
                  <TH role="columnheader" className="min-w-[160px]">
                    Patient
                  </TH>
                  <TH role="columnheader">Ward / Bed</TH>
                  <TH role="columnheader">Consultant</TH>
                  <TH role="columnheader">Stay</TH>
                  <TH role="columnheader" className="w-[1%]">
                    Summary
                  </TH>
                  <TH role="columnheader" className="w-[1%]" srLabel="Actions" />
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {shown.map((s) => {
                  const place = placeOf.get(s.admissionId);
                  const st = statusOf(s);
                  return (
                    <TR key={s.admissionId} role="row" className={S.row}>
                      <td role="cell" className={cell("@min-[660px]:py-[10px]", { full: true })}>
                        <PatientCell
                          name={s.patientName}
                          href={`/summaries/${s.admissionId}`}
                          uhid={s.uhid}
                          age={s.age}
                          sex={s.sex}
                          department={s.department}
                        />
                      </td>
                      <td role="cell" data-label="Ward / Bed" className={cell("text-label text-ink-2", { label: true })}>
                        {place ? `${place.wardName} · ${place.bedNumber}` : "–"}
                      </td>
                      <td role="cell" data-label="Consultant" className={cell("text-label text-ink-2", { label: true })}>
                        {s.consultantName}
                      </td>
                      <td role="cell" data-label="Stay" className={cell("tnum text-label text-ink-2", { label: true })}>
                        {s.dischargedAt ? `Discharged ${fmtDate(s.dischargedAt)}` : `Admitted ${fmtDateTime(s.admittedAt)}`}
                      </td>
                      <td role="cell" data-label="Summary" className={cell(undefined, { label: true })}>
                        <SummaryStatusBadge status={st} />
                      </td>
                      <td role="cell" className={cell("whitespace-nowrap", { end: true })}>
                        <span className="flex flex-wrap justify-end gap-[8px]">
                          <Link
                            href={`/summaries/${s.admissionId}`}
                            className={buttonVariants({ variant: "secondary", size: "sm" })}
                            aria-label={`Open the discharge summary of ${s.patientName}, ${s.uhid}`}
                          >
                            Open
                          </Link>
                          {ipdPrints && (
                            <Link
                              href={`/print/ipd-summary/${s.admissionId}`}
                              className={buttonVariants({ variant: "secondary", size: "sm" })}
                              aria-label={`Print the inpatient summary of ${s.patientName}, ${s.uhid}`}
                            >
                              IPD Summary
                            </Link>
                          )}
                        </span>
                      </td>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            {rows.length > shown.length && (
              <p className="border-t border-line px-gutter py-[10px] text-caption text-ink-3">
                Showing the first {shown.length} of {rows.length}. Narrow the filters to see the rest.
              </p>
            )}
          </div>
        )}
      </Panel>
    </>
  );
}
