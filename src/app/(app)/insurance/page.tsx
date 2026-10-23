import Link from "next/link";
import {
  BedDouble,
  CircleAlert,
  FileQuestion,
  FileSpreadsheet,
  Hourglass,
  ReceiptText,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { getPreauthWorklist, preauthPosition } from "./_lib/data";
import { CoverageBar, PreauthBadge } from "./_lib/ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * §5.12 — the insurance desk's pre-authorisation worklist.
 *
 * Every cashless stay in the hospital on one screen, with the only comparison
 * the desk actually acts on set as a column of its own: what the payer
 * sanctioned against what the stay has cost so far. A bill past its sanction is
 * money the hospital is carrying unauthorised, so those rows sort to the top,
 * carry the tint, and are counted again in the figures above the table.
 *
 * The bill so far is posted lines plus charges already accrued but not yet
 * posted — a live stay is only part-posted, and a sanction read against the
 * posted lines alone would show ₹0 on day six of a ₹60,000 admission.
 *
 * Presentation (Wave 6): the figures are the shared figure card (StatCell and
 * FigureValue, as on the OPD Queue), and each row names the patient in one
 * identity cell (PatientCell, UI-06: the name opens the record, the UHID and
 * the department under it).
 */

/** Cell text one step under the body size, for the facts beside the identity. */
const FACT = "text-label text-ink-2";
/** The quiet second line of a cell. */
const SUB = "mt-[2px] block text-caption text-ink-3 tnum";

export default async function PreauthWorklistPage() {
  await requirePageAccess();
  await ensureSeeded();

  const rows = await getPreauthWorklist();
  const pos = preauthPosition(rows);

  const figures: FigureCardItem[] = [
    { label: "Cashless stays", value: rows.length, icon: BedDouble },
    {
      label: "No request raised",
      value: pos.unraised,
      icon: FileQuestion,
      tone: pos.unraised > 0 ? "warn" : "default",
      note: "admitted without a pre-auth",
    },
    {
      label: "Awaiting decision",
      value: pos.awaitingDecision,
      icon: Hourglass,
      tone: pos.awaitingDecision > 0 ? "info" : "default",
      note: "with the payer",
    },
    { label: "Sanctioned", value: inr(pos.approvedValue), icon: ShieldCheck, note: "approved across all stays" },
    { label: "Billed so far", value: inr(pos.billedValue), icon: ReceiptText, note: "posted and accrued" },
    {
      label: "Past approval",
      value: inr(pos.overValue),
      icon: CircleAlert,
      tone: pos.overValue > 0 ? "warn" : "default",
      note:
        pos.overCount > 0
          ? `${pos.overCount} stay${pos.overCount === 1 ? "" : "s"} over sanction`
          : "every stay within sanction",
    },
  ];

  return (
    <>
      <PageHeader
        title="Pre-Authorisation"
        subtitle={
          rows.length
            ? pos.overCount > 0
              ? `${rows.length} cashless stays, ${pos.overCount} running past the sanctioned amount`
              : `${rows.length} cashless stays under TPA or corporate cover`
            : "No cashless admission is currently open"
        }
        actions={
          <Link href="/insurance/claims" className={buttonVariants({ variant: "secondary" })}>
            <FileSpreadsheet size={14} strokeWidth={2} aria-hidden />
            Claims
          </Link>
        }
      />

      {rows.length > 0 && <FigureCard label="Pre-authorisation position" figures={figures} size="md" />}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck strokeWidth={1.75} />}
            title="No cashless stay to authorise"
            message="Admissions carried by a TPA or a corporate scheme appear here the moment the patient is admitted, so a pre-authorisation can be raised against the working diagnosis. Claims on bills already raised are handled separately."
            action={
              <Link href="/insurance/claims" className={buttonVariants({ variant: "primary" })}>
                Go to claims
              </Link>
            }
          />
        ) : (
          <Table aria-label="Cashless stays">
            <THead>
              <TR>
                <TH className="min-w-[200px]">Patient</TH>
                <TH className="min-w-[150px]">Payer</TH>
                <TH className="w-[1%]">Stay</TH>
                <TH className="min-w-[180px]">Diagnosis / Request No.</TH>
                <TH numeric className="w-[1%]">
                  Estimated
                </TH>
                <TH numeric className="w-[1%]">
                  Approved
                </TH>
                <TH numeric className="w-[1%]">
                  Bill So Far
                </TH>
                <TH className="w-[150px] min-w-[150px]">Against Approval</TH>
                <TH className="w-[1%]">Status</TH>
                <TH className="w-[1%]" srLabel="Action" />
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR
                  key={r.encounterId}
                  className={r.cover.over ? "bg-warn-soft/70 hover:bg-warn-soft" : undefined}
                >
                  <TD className="py-[10px]">
                    {/* One identity cell (UI-06): the name opens the record, the
                        UHID and the department under it. */}
                    <PatientCell
                      name={r.patientName}
                      href={`/patients/${r.patientId}`}
                      uhid={r.uhid}
                      department={r.department}
                    />
                  </TD>

                  <TD className={cn(FACT, "whitespace-nowrap py-[10px]")}>
                    {r.payerName}
                    <span className={SUB}>{r.policyNo ?? "No policy number"}</span>
                  </TD>

                  <TD className={cn(FACT, "whitespace-nowrap py-[10px]")}>
                    {r.admittedAt ? (
                      <>
                        <span className="tnum">{fmtDate(r.admittedAt)}</span>
                        <span className={SUB}>
                          {r.dischargedAt ? `${r.stayDays} bed-days` : `Day ${r.stayDays}`}
                        </span>
                      </>
                    ) : (
                      <span className="text-ink-3">Not admitted</span>
                    )}
                  </TD>

                  <TD className={cn(FACT, "py-[10px]")}>
                    <span
                      title={r.diagnosis ?? undefined}
                      className={cn("block max-w-[280px] truncate", !r.diagnosis && "text-ink-3")}
                    >
                      {r.diagnosis ?? "No diagnosis recorded yet"}
                    </span>
                    <span className={SUB}>{r.preauth ? r.preauth.requestNo : "Not yet requested"}</span>
                  </TD>

                  <TD numeric className={cn(FACT, "whitespace-nowrap")}>
                    {r.preauth ? inr(r.preauth.estimatedAmount) : <span className="text-ink-3">–</span>}
                  </TD>

                  <TD
                    numeric
                    className={cn(
                      "whitespace-nowrap",
                      r.cover.approved === null ? "text-label text-ink-3" : "font-semibold"
                    )}
                  >
                    {r.cover.approved === null ? "–" : inr(r.cover.approved)}
                  </TD>

                  <TD
                    numeric
                    className={cn("whitespace-nowrap font-semibold", r.cover.over && "text-warn")}
                  >
                    {inr(r.bill.total)}
                  </TD>

                  <TD className="py-[10px]">
                    <CoverageBar approved={r.cover.approved} billed={r.bill.total} />
                    <span
                      className={cn(
                        "mt-[6px] block text-[12px] leading-[16px] tnum",
                        r.cover.over ? "font-semibold text-warn" : "text-ink-3"
                      )}
                    >
                      {r.cover.approved === null
                        ? "Nothing sanctioned"
                        : r.cover.over
                          ? `Over by ${inr(r.cover.excess)}`
                          : `${r.cover.utilisation ?? 0}% used · ${inr(r.cover.headroom)} left`}
                    </span>
                  </TD>

                  <TD className="whitespace-nowrap">
                    {r.preauth ? (
                      <PreauthBadge status={r.preauth.status} />
                    ) : (
                      <Badge tone="neutral" dot>
                        Not raised
                      </Badge>
                    )}
                  </TD>

                  <TD className="text-right">
                    <Link
                      href={`/insurance/${r.encounterId}`}
                      className={buttonVariants({
                        variant: r.preauth && r.preauth.status !== "requested" ? "secondary" : "primary",
                        size: "sm",
                      })}
                    >
                      {!r.preauth
                        ? "Raise Pre-auth"
                        : r.preauth.status === "requested"
                          ? "Record Decision"
                          : "Open"}
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
            <tfoot className="border-t-2 border-ink">
              <TR className="hover:bg-transparent">
                <TD colSpan={5} className="text-micro font-semibold uppercase tracking-[0.06em] text-ink">
                  Across {rows.length} cashless stay{rows.length === 1 ? "" : "s"}
                </TD>
                <TD numeric className="whitespace-nowrap font-semibold">
                  {inr(pos.approvedValue)}
                </TD>
                <TD numeric className="whitespace-nowrap font-semibold">
                  {inr(pos.billedValue)}
                </TD>
                <TD colSpan={3} className="text-label">
                  {pos.overValue > 0 ? (
                    <span className="inline-flex items-center gap-[6px] font-semibold text-warn">
                      <TriangleAlert size={14} strokeWidth={2.25} aria-hidden className="shrink-0" />
                      {inr(pos.overValue)} billed beyond sanction
                    </span>
                  ) : (
                    <span className="text-ink-3">Every stay within its sanctioned amount</span>
                  )}
                </TD>
              </TR>
            </tfoot>
          </Table>
        )}
      </Panel>
    </>
  );
}
