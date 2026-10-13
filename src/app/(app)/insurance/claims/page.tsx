import Link from "next/link";
import { FileSpreadsheet } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { billNo } from "@/lib/billing";
import { inr } from "@/lib/money";
import { fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getClaimWorklist, recoveryPosition } from "../_lib/data";
import { ClaimBadge, Figure } from "../_lib/ui";
import { canAccess, requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * §5.13 — claims against final bills.
 *
 * The desk's question is never "how many claims are open" but "how much of what
 * we billed have we actually recovered". So the strip above the table is a
 * recovery position — claimed, settled, disallowed, still outstanding — and the
 * table foots to the same four numbers.
 *
 * Disallowed money gets its own column and its own figure rather than being
 * folded into a settlement percentage: it is the part the hospital writes off
 * or goes back and argues about, and it is exactly what gets lost when a claims
 * screen shows only what came in.
 */
export default async function ClaimsPage() {
  const user = await requirePageAccess();
  await ensureSeeded();
  // Billing works claims too but cannot open pre-authorisation; its own
  // starting point is the billing desk, where final bills are made.
  const canOpenPreauth = canAccess(user.role, "/insurance");
  const canOpenBilling = canAccess(user.role, "/billing");

  const rows = await getClaimWorklist();
  const pos = recoveryPosition(rows);

  return (
    <>
      <PageHeader
        title="Claims"
        subtitle={
          rows.length
            ? `${rows.length} cashless bill${rows.length === 1 ? "" : "s"} · ${inr(pos.outstanding + pos.unclaimedValue)} still to recover`
            : "No cashless bill has been raised yet"
        }
        actions={
          canOpenPreauth ? (
            <Link href="/insurance" className={buttonVariants({ variant: "secondary" })}>
              Pre-Authorisation
            </Link>
          ) : undefined
        }
      />

      {rows.length > 0 && (
        <StatStrip>
          <Figure
            label="Yet to claim"
            value={inr(pos.unclaimedValue)}
            tone={pos.unclaimed > 0 ? "warn" : "default"}
            note={`${pos.unclaimed} final bill${pos.unclaimed === 1 ? "" : "s"} not submitted`}
          />
          <Figure label="Claimed" value={inr(pos.claimed)} note="submitted to payers" />
          <Figure
            label="Settled"
            value={inr(pos.settled)}
            tone={pos.settled > 0 ? "ok" : "default"}
            note="received against claims"
          />
          <Figure
            label="Disallowed"
            value={inr(pos.disallowed)}
            tone={pos.disallowed > 0 ? "critical" : "default"}
            note="written off or to be contested"
          />
          <Figure
            label="Outstanding"
            value={inr(pos.outstanding)}
            tone={pos.outstanding > 0 ? "warn" : "default"}
            note="claimed, neither paid nor disallowed"
          />
        </StatStrip>
      )}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<FileSpreadsheet size={28} strokeWidth={1.5} />}
            title="No claim to raise"
            message="A claim can be raised once a final bill exists on an encounter carried by a TPA or a corporate scheme. Bills are finalised at the billing desk; the payer's share of each one becomes the claimed amount here."
            action={
              canOpenPreauth ? (
                <Link href="/insurance" className={buttonVariants({ variant: "primary" })}>
                  Go to pre-authorisation
                </Link>
              ) : canOpenBilling ? (
                <Link href="/billing" className={buttonVariants({ variant: "primary" })}>
                  Go to billable encounters
                </Link>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient / UHID</TH>
                <TH className="w-[150px]">Payer</TH>
                <TH className="w-[150px]">Bill</TH>
                <TH numeric className="w-[96px]">
                  Bill Gross
                </TH>
                <TH numeric className="w-[98px]">
                  Claimed
                </TH>
                <TH numeric className="w-[96px]">
                  Settled
                </TH>
                <TH numeric className="w-[96px]">
                  Disallowed
                </TH>
                <TH numeric className="w-[98px]">
                  Outstanding
                </TH>
                <TH className="w-[120px]">Status</TH>
                <TH className="w-[112px]" />
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.encounterId}>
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

                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/print/bill/${r.encounterId}`}
                      className="tnum text-[12px] text-ink-2 hover:text-accent hover:underline"
                    >
                      {billNo(r.encounterId)}
                    </Link>
                    <span className="tnum block text-[11px] leading-tight text-ink-3">
                      {r.claim ? r.claim.claimNo : fmtDate(r.billDate)}
                    </span>
                  </TD>

                  <TD numeric className="text-[12px] text-ink-2">
                    {inr(r.gross)}
                  </TD>

                  <TD
                    numeric
                    className={
                      r.claim ? "text-[13.5px] font-semibold" : "text-[12px] italic text-ink-3"
                    }
                  >
                    {r.claim ? inr(r.recovery.claimed) : `${inr(r.claimable)} claimable`}
                  </TD>

                  <TD
                    numeric
                    className={
                      r.recovery.settled > 0
                        ? "text-[13.5px] font-semibold text-ok"
                        : "text-[12px] text-ink-3"
                    }
                  >
                    {r.recovery.settled > 0 ? inr(r.recovery.settled) : "–"}
                  </TD>

                  <TD
                    numeric
                    className={
                      r.recovery.disallowed > 0
                        ? "text-[13.5px] font-semibold text-critical"
                        : "text-[12px] text-ink-3"
                    }
                  >
                    {r.recovery.disallowed > 0 ? inr(r.recovery.disallowed) : "–"}
                  </TD>

                  <TD
                    numeric
                    className={
                      r.recovery.outstanding > 0
                        ? "text-[13.5px] font-semibold text-warn"
                        : "text-[12px] text-ink-3"
                    }
                  >
                    {r.recovery.outstanding > 0 ? inr(r.recovery.outstanding) : "–"}
                  </TD>

                  <TD>
                    {r.claim ? (
                      <ClaimBadge status={r.claim.status} />
                    ) : (
                      <Badge tone="neutral" dot>
                        Not claimed
                      </Badge>
                    )}
                  </TD>

                  <TD className="text-right">
                    <Link
                      href={`/insurance/claims/${r.encounterId}`}
                      className={buttonVariants({
                        variant:
                          !r.claim || r.claim.status === "submitted" || r.claim.status === "queried"
                            ? "primary"
                            : "secondary",
                        size: "sm",
                      })}
                    >
                      {!r.claim
                        ? "Raise Claim"
                        : r.claim.status === "settled" || r.claim.status === "rejected"
                          ? "Open"
                          : "Settle"}
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
            <tfoot className="border-t-2 border-ink">
              <TR className="hover:bg-transparent">
                <TD
                  colSpan={4}
                  className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink"
                >
                  Recovery position across {rows.length} bill{rows.length === 1 ? "" : "s"}
                </TD>
                <TD numeric className="text-[14px] font-semibold">
                  {inr(pos.claimed)}
                </TD>
                <TD numeric className="text-[14px] font-semibold text-ok">
                  {inr(pos.settled)}
                </TD>
                <TD numeric className="text-[14px] font-semibold text-critical">
                  {inr(pos.disallowed)}
                </TD>
                <TD numeric className="text-[14px] font-semibold text-warn">
                  {inr(pos.outstanding)}
                </TD>
                <TD colSpan={2} className="text-[11px] text-ink-3">
                  {pos.unclaimedValue > 0 ? `+ ${inr(pos.unclaimedValue)} not yet claimed` : null}
                </TD>
              </TR>
            </tfoot>
          </Table>
        )}
      </Panel>
    </>
  );
}
