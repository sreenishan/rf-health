import Link from "next/link";
import { ClipboardList, UserPlus } from "lucide-react";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db, patient, consultant, encounter } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { EmptyState, PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  ENCOUNTER_STATUS,
  ENCOUNTER_STATUS_ORDER,
  type EncounterStatus,
} from "@/lib/constants";
import { ageSex, fmtDate, fmtTime } from "@/lib/utils";
import { QuickViewButton } from "@/components/patient-quick-view";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * The front desk's working screen: everyone booked into OPD today, in the order
 * the desk cares about. Tokens are issued in booking order and never move, but
 * the list is sorted by lifecycle stage — whoever is still waiting sits on top.
 *
 * The strip above the queue is read across a counter at arm's length, so the
 * figures are set large in tabular numerals with the caption underneath them.
 */

/** A figure on the strip: the number reads first, the caption second. */
function Figure({ label, value }: { label: string; value: number }) {
  return (
    <Stat
      label={label}
      value={
        <span className="block text-[24px] font-semibold leading-none tracking-[-0.02em]">
          {value}
        </span>
      }
    />
  );
}

const Divider = () => <span aria-hidden className="h-8 w-px shrink-0 bg-line" />;

export default async function OpdQueuePage() {
  await requirePageAccess();
  await ensureSeeded();

  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const booked = await db
      .select({
        id: encounter.id,
        patientId: encounter.patientId,
        department: encounter.department,
        startedAt: encounter.startedAt,
        status: encounter.status,
        name: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantName: consultant.name,
      })
      .from(encounter)
      .innerJoin(patient, eq(encounter.patientId, patient.id))
      .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
      .where(
        and(
          eq(encounter.type, "opd"),
          gte(encounter.startedAt, dayStart),
          lt(encounter.startedAt, dayEnd)
        )
      )
      .orderBy(asc(encounter.startedAt), asc(encounter.id));

  // The token is the serial the patient was handed at the counter, so it is
  // fixed by booking order — not by wherever the row ends up in the sort below.
  const queue = booked.map((row, i) => ({ ...row, token: i + 1 }));

  const stage = (s: string) => {
    const i = ENCOUNTER_STATUS_ORDER.indexOf(s as EncounterStatus);
    return i === -1 ? ENCOUNTER_STATUS_ORDER.length : i;
  };
  const ordered = [...queue].sort(
    (a, b) => stage(a.status) - stage(b.status) || a.startedAt.getTime() - b.startedAt.getTime()
  );

  const counts = new Map<string, number>();
  for (const r of queue) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const present = ENCOUNTER_STATUS_ORDER.filter((s) => counts.has(s));
  const waiting = counts.get(ENCOUNTER_STATUS_ORDER[0]) ?? 0;

  const registerAction = (
    <Link href="/patients/new" className={buttonVariants({ size: "md" })}>
      <UserPlus size={14} strokeWidth={2} />
      Register Patient
    </Link>
  );

  return (
    <>
      <PageHeader
        title="OPD Queue"
        subtitle={`Out-patient department · ${fmtDate(now)}`}
        actions={registerAction}
      />

      {queue.length > 0 && (
        <StatStrip className="py-3">
          <Figure label="Booked Today" value={queue.length} />
          <Divider />
          {present.map((s) => (
            <Figure key={s} label={ENCOUNTER_STATUS[s]} value={counts.get(s) ?? 0} />
          ))}
        </StatStrip>
      )}

      <Panel
        title="Today's Out-Patients"
        bodyClassName="p-0"
        actions={
          ordered.length > 0 ? (
            <span className="text-[11px] text-ink-3 tnum">
              {waiting} still waiting · sorted by stage, token is booking order
            </span>
          ) : undefined
        }
      >
        {ordered.length === 0 ? (
          <EmptyState
            icon={<ClipboardList size={26} strokeWidth={1.5} />}
            title="No OPD visits booked today"
            message="Nobody has been booked into out-patients yet. Register a walk-in, or open an existing patient's record and book their visit from there."
            action={
              <div className="flex items-center gap-2">
                <Link
                  href="/patients"
                  className={buttonVariants({ variant: "secondary", size: "md" })}
                >
                  Find existing patient
                </Link>
                {registerAction}
              </div>
            }
          />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH className="w-[68px]" numeric>
                  Token
                </TH>
                <TH>Patient</TH>
                <TH className="w-[136px]">UHID</TH>
                <TH className="w-[78px] whitespace-nowrap">Age / Sex</TH>
                <TH className="w-[186px]">Department</TH>
                <TH className="w-[186px]">Consultant</TH>
                <TH className="w-[92px]">Booked</TH>
                <TH className="w-[146px]">Status</TH>
              </tr>
            </THead>
            <TBody>
              {ordered.map((r) => (
                <TR key={r.id} clickable className="relative">
                  <TD numeric className="text-[14px] font-semibold text-ink">
                    {String(r.token).padStart(2, "0")}
                  </TD>
                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/patients/${r.patientId}`}
                      className="font-semibold tracking-[-0.005em] text-ink after:absolute after:inset-0 hover:text-accent"
                    >
                      {r.name}
                    </Link>
                    <span className="relative z-[1] ml-[4px] inline-flex align-middle">
                      <QuickViewButton patientId={r.patientId} name={r.name} />
                    </span>
                  </TD>
                  <TDCode>{r.uhid}</TDCode>
                  <TD className="tnum text-ink-2">{ageSex(r.age, r.sex)}</TD>
                  <TD className="text-ink-2">{r.department}</TD>
                  <TD className="text-ink-2">{r.consultantName}</TD>
                  <TD className="text-[12px] tnum text-ink-2">{fmtTime(r.startedAt)}</TD>
                  <TD>
                    <StatusBadge status={r.status} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Panel>
    </>
  );
}
