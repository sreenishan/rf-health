import { Fragment } from "react";
import { and, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { BedDouble, ClipboardList } from "lucide-react";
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
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Figure } from "../_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function InpatientsPage() {
  await requirePageAccess();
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

  return (
    <>
      <PageHeader
        title="My Inpatients"
        subtitle={`${list.length} patient${list.length === 1 ? "" : "s"} currently admitted`}
        actions={
          <Link href="/doctor" className={buttonVariants({ variant: "secondary", size: "md" })}>
            <ClipboardList size={14} />
            OPD Queue
          </Link>
        }
      />

      {list.length > 0 && (
        <StatStrip>
          <Figure label="Admitted" value={list.length} hint="under this roof" />
          <Figure label="Wards" value={wards.length} hint={wards.join(" · ")} />
          <Figure label="Admitted today" value={admittedToday} />
          <Figure label="Emergency" value={emergency} hint="admission type" />
          {longest && (
            <Figure
              label="Longest stay"
              value={`Day ${dayOfStay(longest.admittedAt)}`}
              hint={`${longest.patientName} · ${longest.wardName ?? "no bed"}`}
            />
          )}
        </StatStrip>
      )}

      <Panel bodyClassName="p-0">
        {list.length === 0 ? (
          <EmptyState
            icon={<BedDouble size={30} strokeWidth={1.5} />}
            title="No patients admitted right now"
            message="Once the front desk allots a bed against an admission you advised, the patient appears here for ward rounds and discharge."
            action={
              <Link href="/doctor" className={buttonVariants({ variant: "primary", size: "md" })}>
                Back to OPD queue
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH className="w-[72px]">Bed</TH>
                <TH className="w-[230px]">Patient</TH>
                <TH className="w-[64px]">Age/Sex</TH>
                <TH className="w-[150px]">Department</TH>
                <TH className="w-[150px]">Consultant</TH>
                <TH className="w-[124px]">Admitted</TH>
                <TH className="hidden w-[110px] 2xl:table-cell">Admission</TH>
                <TH className="w-[64px]">Stay</TH>
                <TH className="w-[112px]">Status</TH>
                <TH className="w-[112px]" />
              </TR>
            </THead>
            <TBody>
              {list.map((r, i) => {
                const wardName = r.wardName ?? "Not allotted";
                const opensWard = i === 0 || (list[i - 1].wardName ?? "Not allotted") !== wardName;
                return (
                  <Fragment key={r.admissionId}>
                    {/* Round order made visible: one band per ward, so a
                        consultant walks the list the way they walk the floor. */}
                    {opensWard && (
                      <tr className="bg-surface-3">
                        <td colSpan={10} className="border-y border-line px-2.5 py-1.5">
                          <span className="microlabel">{wardName}</span>
                          <span className="ml-2 text-[10.5px] tnum text-ink-3">
                            {perWard(wardName)} occupied
                          </span>
                        </td>
                      </tr>
                    )}
                    <TR>
                      <TD className="tnum whitespace-nowrap font-medium">{r.bedNumber ?? "–"}</TD>
                      <TD>
                        <Link
                          href={`/doctor/inpatients/${r.admissionId}`}
                          className="font-medium text-ink hover:text-accent hover:underline"
                        >
                          {r.patientName}
                        </Link>
                        <span className="block font-mono text-[11.5px] tnum text-ink-3">{r.uhid}</span>
                      </TD>
                      <TD className="tnum whitespace-nowrap text-ink-2">{ageSex(r.age, r.sex)}</TD>
                      <TD className="text-ink-2">{r.department}</TD>
                      <TD className="text-ink-2">{r.consultantName}</TD>
                      <TD className="tnum whitespace-nowrap text-ink-2">
                        {fmtDate(r.admittedAt)}
                      </TD>
                      <TD className="hidden text-ink-2 2xl:table-cell">{r.admissionType}</TD>
                      <TD className="tnum whitespace-nowrap font-medium">
                        Day {dayOfStay(r.admittedAt)}
                      </TD>
                      <TD>
                        <StatusBadge status={r.status} />
                      </TD>
                      <TD>
                        <Link
                          href={`/doctor/inpatients/${r.admissionId}`}
                          className={buttonVariants({
                            variant: "secondary",
                            size: "sm",
                            className: "w-full",
                          })}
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
      </Panel>
    </>
  );
}
