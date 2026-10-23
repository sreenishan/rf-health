import { Fragment } from "react";
import { and, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { BedDouble, Building2, CalendarPlus, ClipboardList, Hourglass, Siren } from "lucide-react";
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
import { fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/panel";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { PatientCell } from "@/components/patient-cell";
import { HeadingFacts } from "@/components/heading-facts";
import { YouMarker } from "@/components/you-marker";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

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
  const perWard = (name: string) =>
    list.filter((r) => (r.wardName ?? "Not allotted") === name).length;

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
        title="My Inpatients"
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
                  <span
                    className="mt-[2px] min-w-0 truncate text-label text-ink-3"
                    title={`${longest.patientName} · ${longest.wardName ?? "no bed"}`}
                  >
                    {`${longest.patientName} · ${longest.wardName ?? "no bed"}`}
                  </span>
                </StatCell>
              )}
            </ul>
          </Card>
        </section>
      )}

      <Card>
        {list.length === 0 ? (
          // A list empty as a normal state: the compact row in the card, as on the OPD queues and Ward Patients.
          <EmptyState
            variant="compact"
            className="py-[24px]"
            icon={<BedDouble strokeWidth={1.75} />}
            title="No patients admitted right now"
            message="Once the front desk allots a bed against an admission you advised, the patient appears here for ward rounds and discharge."
            action={
              <Link href="/doctor" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                Back to OPD queue
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH className="w-[72px]">Bed</TH>
                {/* UI-06: one identity cell (name, UHID, age and sex, department) keeps Open Chart in view at 1024. */}
                <TH className="min-w-[200px]">Patient</TH>
                <TH>Consultant</TH>
                <TH className="w-[112px]">Admitted</TH>
                <TH className="hidden w-[110px] 2xl:table-cell">Admission</TH>
                <TH className="w-[72px]">Stay</TH>
                <TH className="w-[1%]">Status</TH>
                <TH className="w-[1%]" />
              </TR>
            </THead>
            <TBody>
              {list.map((r, i) => {
                const wardName = r.wardName ?? "Not allotted";
                const opensWard = i === 0 || (list[i - 1].wardName ?? "Not allotted") !== wardName;
                const chart = `/doctor/inpatients/${r.admissionId}`;
                return (
                  <Fragment key={r.admissionId}>
                    {/* Round order made visible: one band per ward, so a
                        consultant walks the list the way they walk the floor. */}
                    {opensWard && (
                      <tr className="bg-surface-3">
                        <td colSpan={8} className="border-y border-line px-gutter py-[7px]">
                          <span className="microlabel">{wardName}</span>
                          <span className="ml-[8px] text-caption tnum text-ink-3">
                            {perWard(wardName)} occupied
                          </span>
                        </td>
                      </tr>
                    )}
                    <TR>
                      <TD className="tnum whitespace-nowrap font-semibold">{r.bedNumber ?? "–"}</TD>
                      <TD className="py-[8px]">
                        <PatientCell
                          name={r.patientName}
                          href={chart}
                          uhid={r.uhid}
                          age={r.age}
                          sex={r.sex}
                          department={r.department}
                        />
                      </TD>
                      <TD className="text-ink-2">
                        {r.consultantName}
                        {mine(r) && <YouMarker />}
                      </TD>
                      <TD className="tnum whitespace-nowrap text-ink-2">{fmtDate(r.admittedAt)}</TD>
                      <TD className="hidden text-ink-2 2xl:table-cell">{r.admissionType}</TD>
                      <TD className="tnum whitespace-nowrap font-medium">Day {dayOfStay(r.admittedAt)}</TD>
                      <TD>
                        <StatusBadge status={r.status} />
                      </TD>
                      <TD>
                        <Link
                          href={chart}
                          className={buttonVariants({ variant: "secondary", size: "sm" })}
                        >
                          Open Chart
                        </Link>
                      </TD>
                    </TR>
                  </Fragment>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
