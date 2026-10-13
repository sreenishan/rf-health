import { Fragment } from "react";
import Link from "next/link";
import { BedDouble } from "lucide-react";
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
import { ageSex, fmtDate } from "@/lib/utils";
import { PageHeader, Panel, EmptyState, StatStrip } from "@/components/ui/panel";
import { buttonVariants } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Figure } from "../../doctor/_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * §5.8 — every patient currently in a bed, ward by ward. The bed comes from the
 * open `bed_occupancy` row (`toTs IS NULL`), which is the one place that knows
 * where a patient physically is right now; a transfer closes one row and opens
 * the next, so this list follows them without any extra bookkeeping.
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
  const perWard = (name: string) => rows.filter((r) => r.wardName === name).length;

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
          rows.length === 0
            ? "No beds occupied right now"
            : `${rows.length} admitted across ${wardNames.length} ${wardNames.length === 1 ? "ward" : "wards"}`
        }
      />

      {rows.length > 0 && (
        <StatStrip>
          <Figure label="In a bed" value={rows.length} hint="across the wards" />
          <Figure label="Wards" value={wardNames.length} hint={wardNames.join(" · ")} />
          <Figure label="Admitted today" value={admittedToday} hint="new charts to open" />
          {longest && (
            <Figure
              label="Longest stay"
              value={`Day ${dayOfStay(longest.admittedAt)}`}
              hint={`${longest.name} · ${longest.bedNumber}`}
            />
          )}
        </StatStrip>
      )}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<BedDouble size={28} strokeWidth={1.5} />}
            title="No patients in the wards"
            message="Every bed is vacant right now. Admissions start from the OPD queue: a consultant advises admission, and the front desk allots the bed."
            action={
              <Link
                href="/nurse"
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                Go to OPD Queue
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH className="w-[76px]">Bed</TH>
                <TH className="w-[230px]">Patient</TH>
                <TH className="w-[64px]">Age/Sex</TH>
                <TH className="w-[180px]">Department</TH>
                <TH className="w-[170px]">Consultant</TH>
                <TH className="w-[120px]">Admitted</TH>
                <TH className="w-[70px]">Stay</TH>
                <TH className="w-[124px]" />
              </TR>
            </THead>
            <TBody>
              {rows.map((r, i) => {
                const opensWard = i === 0 || rows[i - 1].wardName !== r.wardName;
                return (
                  <Fragment key={r.admissionId}>
                    {/* The round is walked ward by ward, so the list is banded
                        the same way rather than repeating the ward per row. */}
                    {opensWard && (
                      <tr className="bg-surface-3">
                        <td colSpan={8} className="border-y border-line px-2.5 py-1.5">
                          <span className="microlabel">{r.wardName}</span>
                          <span className="ml-2 text-[10.5px] tnum text-ink-3">
                            {perWard(r.wardName)} occupied
                          </span>
                        </td>
                      </tr>
                    )}
                    <TR>
                      <TD className="tnum whitespace-nowrap font-medium">{r.bedNumber}</TD>
                      <TD>
                        <Link
                          href={`/nurse/inpatients/${r.admissionId}`}
                          className="font-medium hover:text-accent hover:underline"
                        >
                          {r.name}
                        </Link>
                        <span className="block font-mono text-[11.5px] tnum text-ink-3">{r.uhid}</span>
                      </TD>
                      <TD className="tnum whitespace-nowrap">{ageSex(r.age, r.sex)}</TD>
                      <TD className="text-ink-2">{r.department}</TD>
                      <TD className="text-ink-2">{r.consultantName}</TD>
                      <TD className="tnum whitespace-nowrap text-ink-2">
                        {fmtDate(r.admittedAt)}
                      </TD>
                      <TD className="tnum whitespace-nowrap font-medium">
                        Day {dayOfStay(r.admittedAt)}
                      </TD>
                      <TD>
                        <Link
                          href={`/nurse/inpatients/${r.admissionId}`}
                          className={buttonVariants({
                            variant: "secondary",
                            size: "sm",
                            className: "w-full",
                          })}
                        >
                          Ward Chart
                        </Link>
                      </TD>
                    </TR>
                  </Fragment>
                );
              })}
            </TBody>
          </Table>
        )}
      </Panel>
    </>
  );
}
