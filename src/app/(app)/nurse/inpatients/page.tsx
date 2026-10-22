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
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/*
 * The ward list's one responsive structure, as class lists (the OPD Queue's
 * pattern, #22): a single <table> with one <tr> per patient, laid out by the
 * card's own width (`@container`), so it follows the sidebar.
 *
 *  - from 860px: a real table, its light header pinned under the app header
 *    (61px), thin row rules, every cell vertically centred.
 *  - 640 to 859px: each patient a compact grid row: the patient and the bed on
 *    the first line, consultant, admission date and day of stay as small
 *    labelled facts on the second, Ward Chart on the right.
 *  - under 640px (phone): a stacked row: the patient with the bed top right,
 *    the facts in two columns, then Ward Chart at full width.
 *
 * Explicit ARIA roles keep the table semantics when CSS changes the display.
 * Every class is written out in full so Tailwind's source scan finds it.
 */

/** A patient row: grid (phone, tablet) or table row. Hover and focus tint it. */
const ROW = [
  "relative grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-[16px] py-[14px]",
  "transition-colors duration-150 hover:bg-surface-3 focus-within:bg-surface-3 motion-reduce:transition-none",
  "@min-[640px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,0.6fr)_148px] @min-[640px]:gap-y-[8px] @min-[640px]:px-[20px]",
  "@min-[860px]:table-row @min-[860px]:p-0",
].join(" ");

/** Every body cell. In the table: 8px gutters (20px at the card's edges) and a hairline above. */
const CELL = [
  "block min-w-0",
  "@min-[860px]:table-cell @min-[860px]:border-t @min-[860px]:border-line @min-[860px]:px-[8px] @min-[860px]:py-[12px] @min-[860px]:align-middle",
  "@min-[860px]:first:pl-[20px] @min-[860px]:last:pr-[20px]",
].join(" ");

/**
 * A small caption above a fact in the compact layouts (from the cell's
 * `data-label`), dropped in the table where the column header says it. CSS
 * generated text, so it never adds to the row's text content.
 */
const LABELLED = [
  "before:mb-[2px] before:block before:text-[11px] before:font-semibold before:uppercase before:leading-[16px] before:tracking-[0.06em] before:text-ink-3",
  "before:content-[attr(data-label)]",
  "@min-[860px]:before:content-none",
].join(" ");

/** A column header: light, uppercase micro type, pinned under the app header. */
const TH = [
  "sticky top-[61px] z-10 h-[40px] bg-surface-3 px-[8px] text-left align-middle",
  "text-[11px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap text-ink-3",
  "shadow-[inset_0_-1px_0_var(--color-line)] first:pl-[20px] last:pr-[20px]",
].join(" ");

/**
 * §5.8 — every patient currently in a bed, ward by ward. The bed comes from the
 * open `bed_occupancy` row (`toTs IS NULL`), which is the one place that knows
 * where a patient physically is right now; a transfer closes one row and opens
 * the next, so this list follows them without any extra bookkeeping.
 *
 * The look is the OPD Queue's (#22): the counts under the title, the figures
 * as one card of cells (StatCell, FigureValue), and the list as one table that
 * becomes compact patient rows on narrow cards, banded ward by ward, with the
 * patient's identity in one cell (UI-06 PatientCell). Presentation only: the
 * rows, their order (ward, then bed) and the counts are read as before.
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
          <span className="inline-flex min-w-0 items-center gap-[6px] text-label font-medium text-ink-2">
            <BedDouble size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
            <span className="tnum">
              {rows.length === 0
                ? "No beds occupied right now"
                : `${rows.length} admitted across ${wardNames.length} ${wardNames.length === 1 ? "ward" : "wards"}`}
            </span>
          </span>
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
          <table
            role="table"
            aria-label="Ward patients"
            className="block w-full border-separate border-spacing-0 text-body @min-[860px]:table"
          >
            <thead role="rowgroup" className="hidden @min-[860px]:table-header-group">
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
                className={cn(
                  "block divide-y divide-line @min-[860px]:table-row-group @min-[860px]:divide-y-0",
                  wi > 0 && "border-t border-line @min-[860px]:border-t-0"
                )}
              >
                <tr role="row" className="block @min-[860px]:table-row">
                  <th
                    role="rowheader"
                    scope="rowgroup"
                    colSpan={6}
                    className={cn(
                      "block bg-surface-3 px-[16px] py-[8px] text-left font-normal @min-[640px]:px-[20px] @min-[860px]:table-cell",
                      wi > 0 && "@min-[860px]:border-t @min-[860px]:border-line"
                    )}
                  >
                    <span className="microlabel">{w.name}</span>
                    <span className="ml-[8px] text-[12px] leading-[16px] tnum text-ink-3">
                      {w.rows.length} occupied
                    </span>
                  </th>
                </tr>
                {w.rows.map((r) => (
                  <tr key={r.admissionId} role="row" className={ROW}>
                    {/* Bed: top right of a phone row, beside the patient on a tablet, its own column in the table. */}
                    <td
                      role="cell"
                      className={cn(
                        CELL,
                        "absolute right-[16px] top-[14px]",
                        "@min-[640px]:static @min-[640px]:col-start-4 @min-[640px]:row-start-1 @min-[640px]:self-start"
                      )}
                    >
                      <span className="inline-flex h-[24px] items-center whitespace-nowrap rounded-chip border border-line bg-surface-3 px-[8px] text-label font-semibold tnum text-ink">
                        {/* The column header names it in the table; the compact rows have no header. */}
                        <span className="sr-only @min-[860px]:hidden">Bed </span>
                        {r.bedNumber}
                      </span>
                    </td>

                    {/* Patient: the name (the chart), then UHID, age/sex and department in one cell (UI-06). */}
                    <td
                      role="cell"
                      className={cn(
                        CELL,
                        "order-first col-span-2 pr-[88px]",
                        "@min-[640px]:order-none @min-[640px]:col-span-3 @min-[640px]:col-start-1 @min-[640px]:row-start-1 @min-[640px]:pr-0"
                      )}
                    >
                      <PatientCell
                        name={r.name}
                        href={`/nurse/inpatients/${r.admissionId}`}
                        uhid={r.uhid}
                        age={r.age}
                        sex={r.sex}
                        department={r.department}
                        className="text-[15px] leading-[20px] @min-[860px]:min-w-[220px] @min-[860px]:text-body"
                      />
                    </td>

                    <td role="cell" data-label="Consultant" className={cn(CELL, LABELLED, "col-span-2 text-ink-2 @min-[640px]:col-span-1")}>
                      <span className="block break-words @min-[860px]:min-w-[140px]">{r.consultantName}</span>
                    </td>

                    <td role="cell" data-label="Admitted" className={cn(CELL, LABELLED, "tnum whitespace-nowrap text-ink-2")}>
                      {fmtDate(r.admittedAt)}
                    </td>

                    <td role="cell" data-label="Stay" className={cn(CELL, LABELLED, "tnum whitespace-nowrap font-medium text-ink")}>
                      Day {dayOfStay(r.admittedAt)}
                    </td>

                    {/* Ward Chart: full width on a phone, a fixed column beside the details otherwise. */}
                    <td
                      role="cell"
                      className={cn(
                        CELL,
                        "col-span-2",
                        "@min-[640px]:col-span-1 @min-[640px]:col-start-5 @min-[640px]:row-span-2 @min-[640px]:row-start-1 @min-[640px]:self-center"
                      )}
                    >
                      <Link
                        href={`/nurse/inpatients/${r.admissionId}`}
                        className={cn(
                          buttonVariants({ variant: "secondary", size: "sm" }),
                          "w-full shrink-0 gap-[6px] whitespace-nowrap px-[12px] font-semibold @min-[860px]:w-auto"
                        )}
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
