import Link from "next/link";
import { ClipboardList, UserPlus } from "lucide-react";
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
import { CloseVisitControl } from "@/components/visit-closure";
import { requirePageAccess } from "@/lib/auth";
import { closuresFor, closuresOffered } from "@/lib/visit-closure";
import { recordedOnVisits } from "@/lib/visit-records";
import { todaysOpdVisits } from "./_lib/queue";

export const dynamic = "force-dynamic";

/**
 * The front desk's working screen: everyone booked into OPD today, in the order
 * the desk cares about. Tokens are issued in booking order and never move, but
 * the list is sorted by lifecycle stage — whoever is still waiting sits on top.
 *
 * The strip above the queue is read across a counter at arm's length, so the
 * figures are set large in tabular numerals with the caption underneath them.
 *
 * A visit booked in error, or one whose patient left without being seen, is
 * closed from its row ("Close visit") and leaves the queue; its token is not
 * reissued.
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
  const user = await requirePageAccess();
  await ensureSeeded();

  const now = new Date();
  // The token is the serial the patient was handed at the counter, so it is
  // fixed by booking order — not by wherever the row ends up in the sort below.
  const queue = await todaysOpdVisits(now);

  // Close visit, per row: only the closures this role may record on that visit as it stands.
  const closes = closuresFor(user.role).length > 0;
  const recorded = closes ? await recordedOnVisits(queue.map((r) => r.id)) : new Map();
  const offeredFor = (r: (typeof queue)[number]) =>
    closes ? closuresOffered(user.role, { type: r.type, status: r.status, recorded: recorded.get(r.id) ?? [] }) : [];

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
                  <TD className={closes ? "py-[6px]" : undefined}>
                    <StatusBadge status={r.status} />
                    <CloseVisitControl
                      encounterId={r.id}
                      offered={offeredFor(r)}
                      returnTo="/opd"
                      className="mt-[3px]"
                    />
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
