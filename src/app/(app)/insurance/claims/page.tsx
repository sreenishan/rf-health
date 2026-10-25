import Link from "next/link";
import { Ban, Banknote, FileClock, FileSpreadsheet, Hourglass, ShieldCheck, Send } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_1400, STACK_1400_FOOT, stackCell } from "@/components/ui/stacked-table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { getClaimWorklist, recoveryPosition } from "../_lib/data";
import { ClaimBadge } from "../_lib/ui";
import { canAccess, requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * §5.13 — claims against final bills.
 *
 * The desk's question is never "how many claims are open" but "how much of what
 * we billed have we actually recovered". So the figures above the table are a
 * recovery position — claimed, settled, disallowed, still outstanding — and the
 * table foots to the same four numbers.
 *
 * Disallowed money gets its own column and its own figure rather than being
 * folded into a settlement percentage: it is the part the hospital writes off
 * or goes back and argues about, and it is exactly what gets lost when a claims
 * screen shows only what came in.
 *
 * Presentation (Wave 6): the figures are the shared figure card (StatCell and
 * FigureValue, as on the OPD Queue), and each row names the patient in one
 * identity cell (PatientCell, UI-06).
 */

/** Cell text one step under the body size, for the facts beside the identity. */
const FACT = "text-label text-ink-2";
/** The quiet second line of a cell. */
const SUB = "mt-[2px] block text-caption text-ink-3 tnum";
/** An amount column with nothing in it. */
const NIL = "text-label text-ink-3";

/** Ten columns: a table from 1400px of card, stacked records below it (STACK_1400). */
const S = STACK_1400;
const FOOT = STACK_1400_FOOT;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[1400px]:py-[10px]";
/** Short facts keep to one line in the table. */
const ONE_LINE = "@min-[1400px]:whitespace-nowrap";
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[1400px]:text-right";

export default async function ClaimsPage() {
  const user = await requirePageAccess();
  await ensureSeeded();
  // Billing works claims too but cannot open pre-authorisation; its own
  // starting point is the billing desk, where final bills are made.
  const canOpenPreauth = canAccess(user.role, "/insurance");
  const canOpenBilling = canAccess(user.role, "/billing");

  const rows = await getClaimWorklist();
  const pos = recoveryPosition(rows);

  const figures: FigureCardItem[] = [
    {
      label: "Yet to claim",
      value: inr(pos.unclaimedValue),
      icon: FileClock,
      tone: pos.unclaimed > 0 ? "warn" : "default",
      note: `${pos.unclaimed} final bill${pos.unclaimed === 1 ? "" : "s"} not submitted`,
    },
    { label: "Claimed", value: inr(pos.claimed), icon: Send, note: "submitted to payers" },
    {
      label: "Settled",
      value: inr(pos.settled),
      icon: Banknote,
      tone: pos.settled > 0 ? "ok" : "default",
      note: "received against claims",
    },
    {
      label: "Disallowed",
      value: inr(pos.disallowed),
      icon: Ban,
      tone: pos.disallowed > 0 ? "critical" : "default",
      note: "written off or to be contested",
    },
    {
      label: "Outstanding",
      value: inr(pos.outstanding),
      icon: Hourglass,
      tone: pos.outstanding > 0 ? "warn" : "default",
      note: "claimed, neither paid nor disallowed",
    },
  ];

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
              <ShieldCheck size={14} strokeWidth={2} aria-hidden />
              Pre-Authorisation
            </Link>
          ) : undefined
        }
      />

      {rows.length > 0 && <FigureCard label="Recovery position" figures={figures} size="md" />}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<FileSpreadsheet strokeWidth={1.75} />}
            title="No claim to raise"
            message="A claim can be raised once a final bill exists on an encounter carried by a TPA or a corporate scheme. Bills are finalised at the billing desk; the payer's share of each one becomes the claimed amount here."
            action={
              canOpenPreauth ? (
                <Link href="/insurance" className={buttonVariants({ variant: "secondary" })}>
                  Go to Pre-Authorisation
                </Link>
              ) : canOpenBilling ? (
                <Link href="/billing" className={buttonVariants({ variant: "primary" })}>
                  Go to Billable Encounters
                </Link>
              ) : undefined
            }
          />
        ) : (
          // Ten columns need about 1,300px, more than a 1440 window's card: stacked records below 1400px of
          // card (STACK_1400), so the recovery figures, the status and the row's action never go behind a
          // sideways scroll.
          <div className="@container">
          <Table role="table" aria-label="Cashless bills" className={S.table}>
            <THead role="rowgroup" className={S.head}>
              <TR role="row">
                <TH role="columnheader" className="min-w-[200px]">
                  Patient
                </TH>
                <TH role="columnheader" className="min-w-[150px]">
                  Payer
                </TH>
                <TH role="columnheader" className="w-[1%]">
                  Bill
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Bill Gross
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Claimed
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Settled
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Disallowed
                </TH>
                <TH role="columnheader" numeric className="w-[1%]">
                  Outstanding
                </TH>
                <TH role="columnheader" className="w-[1%]">
                  Status
                </TH>
                <TH role="columnheader" className="w-[1%]" srLabel="Action" />
              </TR>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map((r) => (
                <TR key={r.encounterId} role="row" className={S.row}>
                  <td role="cell" className={cell(ROOMY, { full: true })}>
                    {/* One identity cell (UI-06): the name opens the record, the
                        UHID and the department under it. */}
                    <PatientCell
                      name={r.patientName}
                      href={`/patients/${r.patientId}`}
                      uhid={r.uhid}
                      department={r.department}
                    />
                  </td>

                  <td role="cell" data-label="Payer" className={cell(cn(FACT, ROOMY, ONE_LINE), { label: true })}>
                    {r.payerName}
                    <span className={SUB}>{r.policyNo ?? "No policy number"}</span>
                  </td>

                  <td role="cell" data-label="Bill" className={cell(cn(ROOMY, "whitespace-nowrap"), { label: true })}>
                    <Link
                      href={`/print/bill/${r.encounterId}`}
                      className="font-mono text-label tnum text-ink-2 underline-offset-2 hover:text-accent hover:underline"
                    >
                      {r.billNo}
                    </Link>
                    <span className={SUB}>{r.claim ? r.claim.claimNo : fmtDate(r.billDate)}</span>
                  </td>

                  <td role="cell" data-label="Bill Gross" className={cell(cn(FACT, NUM, "whitespace-nowrap"), { label: true })}>
                    {inr(r.gross)}
                  </td>

                  <td
                    role="cell"
                    data-label="Claimed"
                    className={cell(cn(NUM, "whitespace-nowrap", r.claim ? "font-semibold" : "text-label italic text-ink-3"), {
                      label: true,
                    })}
                  >
                    {r.claim ? inr(r.recovery.claimed) : `${inr(r.claimable)} claimable`}
                  </td>

                  <td
                    role="cell"
                    data-label="Settled"
                    className={cell(cn(NUM, "whitespace-nowrap", r.recovery.settled > 0 ? "font-semibold text-ok" : NIL), {
                      label: true,
                    })}
                  >
                    {r.recovery.settled > 0 ? inr(r.recovery.settled) : "–"}
                  </td>

                  <td
                    role="cell"
                    data-label="Disallowed"
                    className={cell(
                      cn(NUM, "whitespace-nowrap", r.recovery.disallowed > 0 ? "font-semibold text-critical" : NIL),
                      { label: true }
                    )}
                  >
                    {r.recovery.disallowed > 0 ? inr(r.recovery.disallowed) : "–"}
                  </td>

                  <td
                    role="cell"
                    data-label="Outstanding"
                    className={cell(
                      cn(NUM, "whitespace-nowrap", r.recovery.outstanding > 0 ? "font-semibold text-warn" : NIL),
                      { label: true }
                    )}
                  >
                    {r.recovery.outstanding > 0 ? inr(r.recovery.outstanding) : "–"}
                  </td>

                  <td role="cell" data-label="Status" className={cell(ONE_LINE, { label: true })}>
                    {r.claim ? (
                      <ClaimBadge status={r.claim.status} />
                    ) : (
                      <Badge tone="neutral" dot>
                        Not claimed
                      </Badge>
                    )}
                  </td>

                  <td role="cell" className={cell(undefined, { end: true })}>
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
                  </td>
                </TR>
              ))}
            </TBody>
            <tfoot className={FOOT.foot}>
              <TR className={cn(FOOT.row, "hover:bg-transparent")}>
                <td colSpan={4} className={cn(FOOT.cell, FOOT.title)}>
                  Recovery position across {rows.length} bill{rows.length === 1 ? "" : "s"}
                </td>
                <td data-label="Claimed" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold")}>
                  {inr(pos.claimed)}
                </td>
                <td data-label="Settled" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold text-ok")}>
                  {inr(pos.settled)}
                </td>
                <td data-label="Disallowed" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold text-critical")}>
                  {inr(pos.disallowed)}
                </td>
                <td data-label="Outstanding" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold text-warn")}>
                  {inr(pos.outstanding)}
                </td>
                <td colSpan={2} className={cn(FOOT.cell, "basis-full text-label text-ink-3 @min-[1400px]:basis-auto")}>
                  {pos.unclaimedValue > 0 ? `+ ${inr(pos.unclaimedValue)} not yet claimed` : null}
                </td>
              </TR>
            </tfoot>
          </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
