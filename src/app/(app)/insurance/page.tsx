import Link from "next/link";
import { ShieldCheck, TriangleAlert } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { inr } from "@/lib/money";
import { fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getPreauthWorklist, preauthPosition } from "./_lib/data";
import { CoverageBar, Figure, PreauthBadge } from "./_lib/ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * §5.12 — the insurance desk's pre-authorisation worklist.
 *
 * Every cashless stay in the hospital on one screen, with the only comparison
 * the desk actually acts on set as a column of its own: what the payer
 * sanctioned against what the stay has cost so far. A bill past its sanction is
 * money the hospital is carrying unauthorised, so those rows sort to the top,
 * carry the tint, and are counted again in the strip above the table.
 *
 * The bill so far is posted lines plus charges already accrued but not yet
 * posted — a live stay is only part-posted, and a sanction read against the
 * posted lines alone would show ₹0 on day six of a ₹60,000 admission.
 */
export default async function PreauthWorklistPage() {
  await requirePageAccess();
  await ensureSeeded();

  const rows = await getPreauthWorklist();
  const pos = preauthPosition(rows);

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
            Claims
          </Link>
        }
      />

      {rows.length > 0 && (
        <StatStrip>
          <Figure label="Cashless stays" value={rows.length} />
          <Figure
            label="No request raised"
            value={pos.unraised}
            tone={pos.unraised > 0 ? "warn" : "default"}
            note="admitted without a pre-auth"
          />
          <Figure
            label="Awaiting decision"
            value={pos.awaitingDecision}
            tone={pos.awaitingDecision > 0 ? "info" : "default"}
            note="with the payer"
          />
          <Figure label="Sanctioned" value={inr(pos.approvedValue)} note="approved across all stays" />
          <Figure label="Billed so far" value={inr(pos.billedValue)} note="posted and accrued" />
          <Figure
            label="Past approval"
            value={inr(pos.overValue)}
            tone={pos.overValue > 0 ? "warn" : "default"}
            note={
              pos.overCount > 0
                ? `${pos.overCount} stay${pos.overCount === 1 ? "" : "s"} over sanction`
                : "every stay within sanction"
            }
          />
        </StatStrip>
      )}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck size={28} strokeWidth={1.5} />}
            title="No cashless stay to authorise"
            message="Admissions carried by a TPA or a corporate scheme appear here the moment the patient is admitted, so a pre-authorisation can be raised against the working diagnosis. Claims on bills already raised are handled separately."
            action={
              <Link href="/insurance/claims" className={buttonVariants({ variant: "primary" })}>
                Go to claims
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient / UHID</TH>
                <TH className="w-[164px]">Payer</TH>
                <TH className="w-[104px]">Stay</TH>
                <TH>Diagnosis / Request No.</TH>
                <TH numeric className="w-[94px]">
                  Estimated
                </TH>
                <TH numeric className="w-[98px]">
                  Approved
                </TH>
                <TH numeric className="w-[104px]">
                  Bill So Far
                </TH>
                <TH className="w-[136px]">Against Approval</TH>
                <TH className="w-[126px]">Status</TH>
                <TH className="w-[118px]" />
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR
                  key={r.encounterId}
                  className={r.cover.over ? "bg-warn-soft/70 hover:bg-warn-soft" : undefined}
                >
                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/patients/${r.patientId}`}
                      className="font-medium hover:text-accent hover:underline"
                    >
                      {r.patientName}
                    </Link>
                    <span className="tnum block text-[11px] leading-tight text-ink-3">
                      {r.uhid} · {r.department}
                    </span>
                  </TD>

                  <TD className="whitespace-nowrap text-[12px] text-ink-2">
                    {r.payerName}
                    <span className="tnum block text-[11px] leading-tight text-ink-3">
                      {r.policyNo ?? "No policy number"}
                    </span>
                  </TD>

                  <TD className="whitespace-nowrap text-[12px] text-ink-2">
                    {r.admittedAt ? (
                      <>
                        <span className="tnum">{fmtDate(r.admittedAt)}</span>
                        <span className="tnum block text-[11px] leading-tight text-ink-3">
                          {r.dischargedAt ? `${r.stayDays} bed-days` : `Day ${r.stayDays}`}
                        </span>
                      </>
                    ) : (
                      <span className="text-ink-3">Not admitted</span>
                    )}
                  </TD>

                  <TD className="text-[12px] text-ink-2">
                    <span className="block max-w-[300px] truncate">
                      {r.diagnosis ?? "No diagnosis recorded yet"}
                    </span>
                    <span className="tnum block text-[11px] leading-tight text-ink-3">
                      {r.preauth ? r.preauth.requestNo : "Not yet requested"}
                    </span>
                  </TD>

                  <TD numeric className="text-[12px] text-ink-2">
                    {r.preauth ? inr(r.preauth.estimatedAmount) : "–"}
                  </TD>

                  <TD
                    numeric
                    className={
                      r.cover.approved === null
                        ? "text-[12px] text-ink-3"
                        : "text-[13.5px] font-semibold"
                    }
                  >
                    {r.cover.approved === null ? "–" : inr(r.cover.approved)}
                  </TD>

                  <TD
                    numeric
                    className={
                      r.cover.over ? "text-[14px] font-semibold text-warn" : "text-[13.5px] font-semibold"
                    }
                  >
                    {inr(r.bill.total)}
                  </TD>

                  <TD>
                    <CoverageBar approved={r.cover.approved} billed={r.bill.total} />
                    <span
                      className={
                        r.cover.over
                          ? "tnum mt-1 block text-[11px] font-semibold leading-tight text-warn"
                          : "tnum mt-1 block text-[11px] leading-tight text-ink-3"
                      }
                    >
                      {r.cover.approved === null
                        ? "Nothing sanctioned"
                        : r.cover.over
                          ? `Over by ${inr(r.cover.excess)}`
                          : `${r.cover.utilisation ?? 0}% used · ${inr(r.cover.headroom)} left`}
                    </span>
                  </TD>

                  <TD>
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
                <TD
                  colSpan={5}
                  className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink"
                >
                  Across {rows.length} cashless stay{rows.length === 1 ? "" : "s"}
                </TD>
                <TD numeric className="text-[14px] font-semibold">
                  {inr(pos.approvedValue)}
                </TD>
                <TD numeric className="text-[14px] font-semibold">
                  {inr(pos.billedValue)}
                </TD>
                <TD colSpan={3} className="text-[11.5px]">
                  {pos.overValue > 0 ? (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-warn">
                      <TriangleAlert size={13} strokeWidth={2.5} className="shrink-0" />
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
