import Link from "next/link";
import { BedDouble, Building2, CalendarPlus, Hourglass, NotebookPen } from "lucide-react";
import { and, asc, eq, isNull } from "drizzle-orm";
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
import { PageHeader } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { buttonVariants } from "@/components/ui/button";
import { PatientCell } from "@/components/patient-cell";
import { HeadingFacts } from "@/components/heading-facts";
import { TH } from "@/components/queue-table-classes";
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
 * §5.8 — every patient currently in a bed, ward by ward. The bed comes from the
 * open `bed_occupancy` row (`toTs IS NULL`), which is the one place that knows
 * where a patient physically is right now; a transfer closes one row and opens
 * the next, so this list follows them without any extra bookkeeping.
 *
 * The look is the OPD Queue's (#22): the counts under the title, the figures
 * as one card of cells (StatCell, FigureValue), and the list as one table that
 * becomes compact patient rows on narrow cards, banded ward by ward, with the
 * patient's identity in one cell (UI-06 PatientCell). The list's structure is
 * shared with the doctor's Inpatients (@/components/ward-list-classes).
 * Presentation only: the rows, their order (ward, then bed) and the counts are
 * read as before.
 *
 * Test hooks to keep: one row (role row) per patient holding the UHID, whose
 * links to /nurse/inpatients/<admissionId> are the name and "Ward Chart".
 */
export default async function WardPatientsPage() {
  await requirePageAccess();
  const rows = await db
      .select({
        admissionId: admission.id,
        admittedAt: admission.admittedAt,
        bedNumber: bed.bedNumber,
        wardName: ward.name,
        name: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        department: encounter.department,
        consultantName: consultant.name,
      })
      .from(admission)
      .innerJoin(
        bedOccupancy,
        and(eq(bedOccupancy.admissionId, admission.id), isNull(bedOccupancy.toTs))
      )
      .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(isNull(admission.dischargedAt))
      .orderBy(asc(ward.id), asc(bed.bedNumber));

  const wardNames = [...new Set(rows.map((r) => r.wardName))];
  // The round is walked ward by ward, so the list is banded the same way
  // rather than repeating the ward on every row (same order as the query).
  const byWard = wardNames.map((name) => ({ name, rows: rows.filter((r) => r.wardName === name) }));

  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const admittedToday = rows.filter((r) => r.admittedAt >= dayStart).length;
  const longest = rows.reduce<(typeof rows)[number] | undefined>(
    (worst, r) => (!worst || r.admittedAt < worst.admittedAt ? r : worst),
    undefined
  );

  return (
    <>
      <PageHeader
        title="Ward Patients"
        subtitle={
          <HeadingFacts
            facts={[
              {
                text:
                  rows.length === 0
                    ? "No beds occupied right now"
                    : `${rows.length} admitted across ${wardNames.length} ${wardNames.length === 1 ? "ward" : "wards"}`,
                icon: BedDouble,
                strong: true,
              },
            ]}
          />
        }
      />

      {rows.length > 0 && (
        // The figures as one card of cells with hairline separators (the card's
        // line showing through a 1px grid gap): two columns on a phone, one row
        // from 720px. Every number is counted above, as before.
        <section aria-label="Ward summary" className="@container mb-[20px]">
          <Card as="div">
            <ul className="grid grid-cols-2 gap-px bg-line @min-[720px]:grid-cols-4">
              <StatCell label="In a bed" icon={<BedDouble strokeWidth={2} />}>
                <FigureValue value={rows.length} className="mt-[6px]" />
                <span className="mt-[2px] text-label text-ink-3">across the wards</span>
              </StatCell>
              <StatCell label="Wards" icon={<Building2 strokeWidth={2} />}>
                <FigureValue value={wardNames.length} className="mt-[6px]" />
                <span className="mt-[2px] break-words text-label text-ink-3">{wardNames.join(" · ")}</span>
              </StatCell>
              <StatCell
                label="Admitted today"
                icon={<CalendarPlus strokeWidth={2} />}
                iconClassName={admittedToday > 0 ? "text-info" : undefined}
              >
                <FigureValue value={admittedToday} tone={admittedToday > 0 ? "info" : "default"} className="mt-[6px]" />
                <span className="mt-[2px] text-label text-ink-3">new charts to open</span>
              </StatCell>
              {longest && (
                <StatCell label="Longest stay" icon={<Hourglass strokeWidth={2} />}>
                  <FigureValue value={`Day ${dayOfStay(longest.admittedAt)}`} className="mt-[6px]" />
                  <span
                    className="mt-[2px] min-w-0 truncate text-label text-ink-3"
                    title={`${longest.name} · ${longest.bedNumber}`}
                  >
                    {`${longest.name} · ${longest.bedNumber}`}
                  </span>
                </StatCell>
              )}
            </ul>
          </Card>
        </section>
      )}

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            variant="compact"
            className="py-[24px]"
            icon={<BedDouble strokeWidth={1.75} />}
            title="No patients in the wards"
            message="Every bed is vacant right now. Admissions start from the OPD queue: a consultant advises admission, and the front desk allots the bed."
            action={
              <Link href="/nurse" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                Go to OPD Queue
              </Link>
            }
          />
        </Card>
      ) : (
        <Card className="@container">
          {/* One table at every width (@/components/ward-list-classes), shared with the doctor's Inpatients. */}
          <table
            role="table"
            aria-label="Ward patients"
            className={cn("block w-full border-separate border-spacing-0 text-body", WARD_TABLE_MODE.table)}
          >
            <thead role="rowgroup" className={cn("hidden", WARD_TABLE_MODE.thead)}>
              <tr role="row">
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  Bed
                </th>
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
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            {byWard.map((w, wi) => (
              // One row group per ward, opened by its band: the ward's name and
              // how many of its beds are occupied.
              <tbody
                key={w.name}
                role="rowgroup"
                className={cn("block divide-y divide-line", WARD_TABLE_MODE.tbody, wi > 0 && WARD_NEXT_BODY)}
              >
                <tr role="row" className={WARD_BAND_ROW}>
                  <th
                    role="rowheader"
                    scope="rowgroup"
                    colSpan={6}
                    className={cn(WARD_BAND, wi > 0 && WARD_NEXT_BAND)}
                  >
                    <span className="microlabel">{w.name}</span>
                    <span className="ml-[8px] text-caption tnum text-ink-3">
                      {w.rows.length} occupied
                    </span>
                  </th>
                </tr>
                {w.rows.map((r) => (
                  <tr key={r.admissionId} role="row" className={WARD_ROW}>
                    {/* Bed: top right of a phone row, beside the patient on a tablet, its own column in the table. */}
                    <td role="cell" className={cn(WARD_CELL, WARD_BED_CELL)}>
                      <span className={BED_CHIP}>
                        {/* The column header names it in the table; the compact rows have no header. */}
                        <span className="sr-only @min-[860px]:hidden">Bed </span>
                        {r.bedNumber}
                      </span>
                    </td>

                    {/* Patient: the name (the chart), then UHID, age/sex and department in one cell (UI-06). */}
                    <td role="cell" className={cn(WARD_CELL, WARD_PATIENT_CELL)}>
                      <PatientCell
                        name={r.name}
                        href={`/nurse/inpatients/${r.admissionId}`}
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
                      <span className="block break-words @min-[860px]:min-w-[140px]">{r.consultantName}</span>
                    </td>

                    <td
                      role="cell"
                      data-label="Admitted"
                      className={cn(WARD_CELL, WARD_LABELLED, "tnum whitespace-nowrap text-ink-2")}
                    >
                      {fmtDate(r.admittedAt)}
                    </td>

                    <td
                      role="cell"
                      data-label="Stay"
                      className={cn(WARD_CELL, WARD_LABELLED, "tnum whitespace-nowrap font-medium text-ink")}
                    >
                      Day {dayOfStay(r.admittedAt)}
                    </td>

                    {/* Ward Chart: full width on a phone, a fixed column beside the details otherwise. */}
                    <td role="cell" className={cn(WARD_CELL, WARD_ACTION_CELL)}>
                      <Link
                        href={`/nurse/inpatients/${r.admissionId}`}
                        className={cn(buttonVariants({ variant: "secondary", size: "sm" }), WARD_ACTION)}
                      >
                        <NotebookPen size={14} strokeWidth={2} aria-hidden />
                        Ward Chart
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </Card>
      )}
    </>
  );
}
