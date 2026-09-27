import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarPlus, Stethoscope, TriangleAlert } from "lucide-react";
import { desc, eq } from "drizzle-orm";
import { db, patient, encounter, consultant } from "@/lib/db";
import { PatientHeader } from "@/components/patient-header";
import { EmptyState, Panel, Stat } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { fmtDate, fmtDateTime, SEX_LABEL } from "@/lib/utils";

export const dynamic = "force-dynamic";

/**
 * The patient record. Everything clinical hangs off the encounter list — an OPD
 * row opens the consultation it belongs to; an inpatient row is shown with its
 * status only, since the ward and billing screens own that journey.
 *
 * The right-hand rail carries the facts a clerk is asked for on the phone —
 * how they are registered, what is flagged on them, how often they have been
 * seen — so the record answers those without a second screen.
 */

/** A label/value line for the record rail. Values sit hard against the label. */
function RailRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "critical" | "muted";
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="microlabel shrink-0">{label}</span>
      <span
        className={
          tone === "critical"
            ? "text-right text-[12.5px] font-medium leading-snug text-critical tnum"
            : tone === "muted"
              ? "text-right text-[12.5px] leading-snug text-ink-3 tnum"
              : "text-right text-[12.5px] font-medium leading-snug text-ink tnum"
        }
      >
        {value}
      </span>
    </div>
  );
}

export default async function PatientProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const patientId = Number(id);
  if (!Number.isInteger(patientId)) notFound();

  const p = db.select().from(patient).where(eq(patient.id, patientId)).get();
  if (!p) notFound();

  const encounters = db
    .select({
      id: encounter.id,
      type: encounter.type,
      department: encounter.department,
      startedAt: encounter.startedAt,
      status: encounter.status,
      consultantName: consultant.name,
    })
    .from(encounter)
    .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
    .where(eq(encounter.patientId, p.id))
    .orderBy(desc(encounter.startedAt), desc(encounter.id))
    .all();

  const opdCount = encounters.filter((e) => e.type === "opd").length;
  const ipdCount = encounters.length - opdCount;
  const lastSeen = encounters[0]?.startedAt;
  const firstSeen = encounters[encounters.length - 1]?.startedAt;
  const departments = [...new Set(encounters.map((e) => e.department))];

  const allergies = p.allergies?.trim();
  const hasAllergy = !!allergies && !/^(nil|none|nkda|no known)/i.test(allergies);

  const bookOpd = (
    <Link href={`/patients/${p.id}/book-opd`} className={buttonVariants({ size: "lg" })}>
      <CalendarPlus size={15} strokeWidth={2} />
      Book OPD Visit
    </Link>
  );

  return (
    <>
      <div className="mb-2 text-[11px] text-ink-3">
        <Link href="/patients" className="hover:text-accent hover:underline">
          Patients
        </Link>
        <span className="mx-1.5">/</span>
        <span className="tnum">{p.uhid}</span>
      </div>

      <PatientHeader patient={p} linkToProfile={false} right={bookOpd} />

      <div className="grid grid-cols-12 gap-4">
        {/* ── Encounter history ──────────────────────────────────────────── */}
        <div className="col-span-12 xl:col-span-8">
          <Panel
            title="Encounter History"
            bodyClassName="p-0"
            actions={
              encounters.length > 0 ? (
                <span className="text-[11px] text-ink-3 tnum">
                  {encounters.length} {encounters.length === 1 ? "visit" : "visits"} on record
                </span>
              ) : undefined
            }
          >
            {encounters.length === 0 ? (
              <EmptyState
                icon={<Stethoscope size={26} strokeWidth={1.5} />}
                title="No encounters on record"
                message={`${p.name} is registered but has not been seen yet. Book an OPD visit to place them in today's queue for a consultant.`}
                action={bookOpd}
              />
            ) : (
              <Table>
                <THead>
                  <tr>
                    <TH className="w-[152px]">Date &amp; Time</TH>
                    <TH className="w-[54px]">Type</TH>
                    <TH>Department</TH>
                    <TH className="w-[150px]">Consultant</TH>
                    <TH className="w-[146px]">Status</TH>
                    <TH className="w-[142px]">Record</TH>
                  </tr>
                </THead>
                <TBody>
                  {encounters.map((e) => (
                    <TR key={e.id}>
                      <TD className="whitespace-nowrap text-[12px] tnum text-ink-2">
                        {fmtDateTime(e.startedAt)}
                      </TD>
                      <TD>
                        <Badge tone={e.type === "opd" ? "neutral" : "info"}>
                          {e.type.toUpperCase()}
                        </Badge>
                      </TD>
                      <TD className="whitespace-nowrap text-ink-2">{e.department}</TD>
                      <TD className="whitespace-nowrap font-medium">{e.consultantName}</TD>
                      <TD>
                        <StatusBadge status={e.status} />
                      </TD>
                      <TD className="whitespace-nowrap">
                        {e.type === "opd" ? (
                          <Link
                            href={`/doctor/consult/${e.id}`}
                            className="font-medium text-accent hover:underline"
                          >
                            Open consultation
                          </Link>
                        ) : (
                          <span className="text-ink-3">Inpatient stay</span>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        </div>

        {/* ── Record rail ────────────────────────────────────────────────── */}
        <div className="col-span-12 flex flex-col gap-4 xl:col-span-4">
          <Panel title="Registration" bodyClassName="px-[20px] py-[8px]">
            <div className="divide-y divide-line">
              <RailRow label="UHID" value={p.uhid} />
              <RailRow label="Registered" value={fmtDate(p.createdAt)} />
              <RailRow label="Age / Sex" value={`${p.age} years · ${SEX_LABEL[p.sex]}`} />
              <RailRow label="Mobile" value={p.phone} />
              <div className="py-1.5">
                <div className="microlabel">Address</div>
                <p className="mt-0.5 text-[12.5px] leading-snug text-ink">{p.address}</p>
              </div>
            </div>
          </Panel>

          <Panel title="Clinical Flags" bodyClassName="px-[20px] py-[8px]">
            <div className="divide-y divide-line">
              <RailRow
                label="Blood Group"
                value={p.bloodGroup ?? "Not recorded"}
                tone={p.bloodGroup ? "critical" : "muted"}
              />
              <div className="py-1.5">
                <div className="microlabel">Allergies</div>
                {hasAllergy ? (
                  <p className="mt-1 flex items-start gap-1.5 rounded border border-critical-border bg-critical-soft px-2 py-1.5 text-[12px] font-medium leading-snug text-critical">
                    <TriangleAlert size={12} strokeWidth={2.5} className="mt-px shrink-0" />
                    {allergies}
                  </p>
                ) : (
                  <p className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
                    {allergies || "None recorded"}
                  </p>
                )}
              </div>
            </div>
          </Panel>

          <Panel title="Visit Summary" bodyClassName="p-[20px]">
            {encounters.length === 0 ? (
              <p className="text-[12px] leading-snug text-ink-3">
                No visits yet. The first OPD booking starts this patient&rsquo;s history.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-x-3 gap-y-3">
                  <Stat
                    label="Visits"
                    value={
                      <span className="text-[19px] font-semibold leading-none">
                        {encounters.length}
                      </span>
                    }
                  />
                  <Stat
                    label="Out-patient"
                    value={<span className="text-[19px] font-semibold leading-none">{opdCount}</span>}
                  />
                  <Stat
                    label="Inpatient"
                    value={<span className="text-[19px] font-semibold leading-none">{ipdCount}</span>}
                  />
                </div>
                <div className="mt-3 divide-y divide-line border-t border-line pt-1.5">
                  <RailRow label="First Seen" value={fmtDate(firstSeen)} />
                  <RailRow label="Last Seen" value={fmtDate(lastSeen)} />
                </div>
                <div className="mt-2.5 border-t border-line pt-2.5">
                  <div className="microlabel mb-1.5">Departments Seen</div>
                  <div className="flex flex-wrap gap-1">
                    {departments.map((d) => (
                      <Badge key={d}>{d}</Badge>
                    ))}
                  </div>
                </div>
              </>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
