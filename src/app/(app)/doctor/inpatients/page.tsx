import { and, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { BedDouble, Building2, CalendarPlus, ClipboardList, Hourglass, NotebookPen, Siren } from "lucide-react";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  consultant,
  encounter,
  patient,
  ward,
} from "@/lib/db";
import { dayOfStay } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/panel";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { PatientCell } from "@/components/patient-cell";
import { HeadingFacts } from "@/components/heading-facts";
import { YouMarker } from "@/components/you-marker";
import { PILL, TH } from "@/components/queue-table-classes";
import {
  BED_CHIP,
  WARD_ACTION,
  WARD_ACTION_CELL,
  WARD_BAND,
  WARD_BAND_ROW,
  WARD_BED_CELL,
  WARD_CELL,
  WARD_LABELLED,
  WARD_NEXT_BAND,
  WARD_NEXT_BODY,
  WARD_PATIENT,
  WARD_PATIENT_CELL,
  WARD_ROW,
  WARD_TABLE_MODE,
} from "@/components/ward-list-classes";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * The doctor's Inpatients: every open stay, ward by ward, bed by bed (the
 * owner kept "everyone"; the doctor's own stays say "You", D-42).
 *
 * The look is Ward Patients' (Wave 3): the list's fact under the title, the
 * figures as one card of cells (StatCell, FigureValue), and the list as one
 * table that becomes compact patient rows on narrow cards, banded ward by
 * ward (@/components/ward-list-classes), with the patient's identity in one
 * cell (UI-06 PatientCell). Presentation only: the rows, their order and the
 * counts are read as before.
 *
 * Test hooks to keep: one row (role row) per stay holding the UHID and the
 * consultant's name, whose links to /doctor/inpatients/<admissionId> are the
 * name and "Open Chart".
 */
export default async function InpatientsPage() {
  const user = await requirePageAccess();
  const rows = await db
      .select({
        admissionId: admission.id,
        admittedAt: admission.admittedAt,
        admissionType: admission.admissionType,
        status: encounter.status,
        department: encounter.department,
        patientName: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantId: encounter.consultantId,
        consultantName: consultant.name,
        bedNumber: bed.bedNumber,
        wardName: ward.name,
      })
      .from(admission)
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .leftJoin(
        bedOccupancy,
        and(eq(bedOccupancy.admissionId, admission.id), isNull(bedOccupancy.toTs))
      )
      .leftJoin(bed, eq(bed.id, bedOccupancy.bedId))
      .leftJoin(ward, eq(ward.id, bed.wardId))
      .where(isNull(admission.dischargedAt));

  // Ward round order: work the wards one at a time, bed by bed.
  const list = [...rows].sort(
    (a, b) =>
      (a.wardName ?? "").localeCompare(b.wardName ?? "") ||
      (a.bedNumber ?? "").localeCompare(b.bedNumber ?? "")
  );

  const wards = [...new Set(list.map((r) => r.wardName ?? "Not allotted"))];
  // One band per ward, in the list's order (a stay with no bed yet under "Not allotted").
  const byWard = wards.map((name) => ({
    name,
    rows: list.filter((r) => (r.wardName ?? "Not allotted") === name),
  }));

  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const admittedToday = list.filter((r) => r.admittedAt >= dayStart).length;
  const longest = list.reduce<(typeof list)[number] | undefined>(
    (worst, r) => (!worst || r.admittedAt < worst.admittedAt ? r : worst),
    undefined
  );
  const emergency = list.filter((r) => r.admissionType === "Emergency").length;
  // D-42 (owner decision A): the signed-in doctor's own patients say "You", as
  // on the OPD Queue. Display only: the list still shows every consultant's stays.
  const mine = (r: (typeof list)[number]) => user.consultantId !== null && r.consultantId === user.consultantId;

  return (
    <>
      <PageHeader
        title="Inpatients"
        // The list's one fact, as Ward Patients says its own (the OPD Queue's heading line).
        subtitle={
          <HeadingFacts
            facts={[
              {
                text: `${list.length} patient${list.length === 1 ? "" : "s"} currently admitted`,
                icon: BedDouble,
                strong: true,
              },
            ]}
          />
        }
        actions={
          <Link href="/doctor" className={buttonVariants({ variant: "secondary", size: "md" })}>
            <ClipboardList size={14} />
            OPD Queue
          </Link>
        }
      />

      {/* The ward round's figures, as one card of cells with hairline separators (the OPD Queue's summary).
          Two columns on a phone, the last across both; one row of five from 720px of its own width. */}
      {list.length > 0 && (
        <section aria-label="Inpatient summary" className="@container mb-[20px]">
          <Card as="div">
            <ul className="grid grid-cols-2 gap-px bg-line @min-[720px]:grid-cols-5">
              <StatCell label="Admitted" icon={<BedDouble />}>
                <FigureValue value={list.length} className="mt-[6px]" />
                <span className="mt-[2px] text-label text-ink-3">under this roof</span>
              </StatCell>
              <StatCell label="Wards" icon={<Building2 />}>
                <FigureValue value={wards.length} className="mt-[6px]" />
                <span className="mt-[2px] break-words text-label text-ink-3">{wards.join(" · ")}</span>
              </StatCell>
              {/* Toned as on Ward Patients: a new admission is a chart to open. */}
              <StatCell
                label="Admitted today"
                icon={<CalendarPlus />}
                iconClassName={admittedToday > 0 ? "text-info" : undefined}
              >
                <FigureValue value={admittedToday} tone={admittedToday > 0 ? "info" : "default"} className="mt-[6px]" />
              </StatCell>
              <StatCell label="Emergency" icon={<Siren />}>
                <FigureValue value={emergency} className="mt-[6px]" />
                <span className="mt-[2px] text-label text-ink-3">admission type</span>
              </StatCell>
              {longest && (
                <StatCell label="Longest stay" icon={<Hourglass />} className="col-span-2 @min-[720px]:col-span-1">
                  <FigureValue value={`Day ${dayOfStay(longest.admittedAt)}`} className="mt-[6px]" />
                  {/* The patient's name in full: it wraps, as the Wards line does, never cut short. The bed,
                      as Ward Patients says it, so the two lists' notes agree. */}
                  <span className="mt-[2px] min-w-0 break-words text-label text-ink-3">
                    {`${longest.patientName} · ${longest.bedNumber ?? "no bed"}`}
                  </span>
                </StatCell>
              )}
            </ul>
          </Card>
        </section>
      )}

      {list.length === 0 ? (
        <Card>
          {/* A list empty as a normal state: the compact row in the card, as on the OPD queues and Ward Patients. */}
          <EmptyState
            variant="compact"
            className="py-[24px]"
            icon={<BedDouble strokeWidth={1.75} />}
            title="No patients admitted right now"
            message="Once the front desk allots a bed against an admission you advised, the patient appears here for ward rounds and discharge."
            action={
              <Link href="/doctor" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                Back to OPD Queue
              </Link>
            }
          />
        </Card>
      ) : (
        // One table at every width, the structure Ward Patients uses (@/components/ward-list-classes):
        // a real table from 860px of the card's width, compact patient rows under it, and Open Chart
        // always in reach on a phone (UI-26). Round order made visible: one band per ward, so a
        // consultant walks the list the way they walk the floor.
        <Card className="@container">
          <table
            role="table"
            aria-label="Inpatients"
            className={cn("block w-full border-separate border-spacing-0 text-body", WARD_TABLE_MODE.table)}
          >
            <thead role="rowgroup" className={cn("hidden", WARD_TABLE_MODE.thead)}>
              <tr role="row">
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  Bed
                </th>
                {/* UI-06: one identity cell (name, UHID, age and sex, department). */}
                <th role="columnheader" scope="col" className={TH}>
                  Patient
                </th>
                <th role="columnheader" scope="col" className={TH}>
                  Consultant
                </th>
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  Admitted
                </th>
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  Stay
                </th>
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  Status
                </th>
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            {byWard.map((w, wi) => (
              <tbody
                key={w.name}
                role="rowgroup"
                className={cn("block divide-y divide-line", WARD_TABLE_MODE.tbody, wi > 0 && WARD_NEXT_BODY)}
              >
                <tr role="row" className={WARD_BAND_ROW}>
                  <th role="rowheader" scope="rowgroup" colSpan={7} className={cn(WARD_BAND, wi > 0 && WARD_NEXT_BAND)}>
                    <span className="microlabel">{w.name}</span>
                    <span className="ml-[8px] text-caption tnum text-ink-3">{w.rows.length} occupied</span>
                  </th>
                </tr>
                {w.rows.map((r) => {
                  const chart = `/doctor/inpatients/${r.admissionId}`;
                  return (
                    <tr key={r.admissionId} role="row" className={WARD_ROW}>
                      {/* Bed: top right of a phone row, beside the patient on a tablet, its own column in the table. */}
                      <td role="cell" className={cn(WARD_CELL, WARD_BED_CELL)}>
                        <span className={BED_CHIP}>
                          {/* The column header names it in the table; the compact rows have no header. */}
                          <span className="sr-only @min-[860px]:hidden">Bed </span>
                          {r.bedNumber ?? "–"}
                        </span>
                      </td>

                      {/* Patient: the name (the chart), then UHID, age/sex and department in one cell (UI-06). */}
                      <td role="cell" className={cn(WARD_CELL, WARD_PATIENT_CELL)}>
                        <PatientCell
                          name={r.patientName}
                          href={chart}
                          uhid={r.uhid}
                          age={r.age}
                          sex={r.sex}
                          department={r.department}
                          className={WARD_PATIENT}
                        />
                      </td>

                      <td
                        role="cell"
                        data-label="Consultant"
                        className={cn(WARD_CELL, WARD_LABELLED, "col-span-2 text-ink-2 @min-[640px]:col-span-1")}
                      >
                        <span className="block break-words @min-[860px]:min-w-[140px]">
                          {r.consultantName}
                          {mine(r) && <YouMarker />}
                        </span>
                      </td>

                      {/* Admitted: the date, and the admission type under it. */}
                      <td
                        role="cell"
                        data-label="Admitted"
                        className={cn(WARD_CELL, WARD_LABELLED, "tnum whitespace-nowrap text-ink-2")}
                      >
                        {fmtDate(r.admittedAt)}
                        <span className="block text-caption text-ink-3">{r.admissionType}</span>
                      </td>

                      <td
                        role="cell"
                        data-label="Stay"
                        className={cn(WARD_CELL, WARD_LABELLED, "tnum whitespace-nowrap font-medium text-ink")}
                      >
                        Day {dayOfStay(r.admittedAt)}
                      </td>

                      <td role="cell" data-label="Status" className={cn(WARD_CELL, WARD_LABELLED, "whitespace-nowrap")}>
                        <StatusBadge status={r.status} className={PILL} />
                      </td>

                      {/* Open Chart: full width on a phone, a fixed column beside the details otherwise. */}
                      <td role="cell" className={cn(WARD_CELL, WARD_ACTION_CELL)}>
                        <Link
                          href={chart}
                          className={cn(buttonVariants({ variant: "secondary", size: "sm" }), WARD_ACTION)}
                        >
                          <NotebookPen size={14} strokeWidth={2} aria-hidden />
                          Open Chart
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </Card>
      )}
    </>
  );
}
