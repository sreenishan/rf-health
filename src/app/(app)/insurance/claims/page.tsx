import Link from "next/link";
import { Ban, Banknote, FileClock, FileSpreadsheet, Hourglass, ShieldCheck, Send } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_860, STACK_860_FOOT, stackCell } from "@/components/ui/stacked-table";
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
 * Disallowed money gets its own figure rather than being folded into a
 * settlement percentage: it is the part the hospital writes off or goes back
 * and argues about, and it is exactly what gets lost when a claims screen shows
 * only what came in. It sits under the settled amount, in red once above zero.
 *
 * Presentation (Wave 6): the figures are the shared figure card (StatCell and
 * FigureValue, as on the OPD Queue), and each row names the patient in one
 * identity cell (PatientCell, UI-06).
 *
 * Seven columns, so the list is a table on every laptop: the payer and the
 * policy number are a line under the patient, the claimed amount leads the
 * bill's gross under it, and the settled amount leads the disallowed one.
 */

/** Cell text one step under the body size, for the facts beside the identity. */
const FACT = "text-label text-ink-2";
/** The quiet second line of a cell. */
const SUB = "mt-[2px] block text-caption text-ink-3 tnum";
/** An amount column with nothing in it. */
const NIL = "text-label text-ink-3";

/**
 * A table on every laptop (from 860px of card, STACK_860), stacked records on a tablet and a phone. With its
 * cells on 10px sides, two headings over two figures each and the policy number free to go under the payer, the
 * list needs about 830px: inside a 1024 window's card (about 900px), more than a 768 tablet's (about 718px).
 */
const S = STACK_860;
const FOOT = STACK_860_FOOT;
/** The table's cells on 10px sides (the gutter at the row's ends), for seven columns in a laptop's card. */
const SIDES = "@min-[860px]:px-[10px]";
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, cn(SIDES, className));
/** The heading cells on the same sides; a heading of two parts takes two lines where it must. */
const HEAD = "px-[10px] whitespace-normal";
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[860px]:py-[10px]";
/** Short facts keep to one line in the table. */
const ONE_LINE = "@min-[860px]:whitespace-nowrap";
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[860px]:text-right";

/** A bill's one action, named for the next step. */
function claimAction(r: { claim?: { status: string } | null }): string {
  if (!r.claim) return "Raise Claim";
  return r.claim.status === "settled" || r.claim.status === "rejected" ? "Open" : "Settle";
}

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
          // A table on a laptop, stacked records on a tablet and a phone (STACK_860): the recovery figures, the
          // status and the row's action never go behind a sideways scroll.
          <div className="@container">
          <Table role="table" aria-label="Cashless bills" className={S.table}>
            <THead role="rowgroup" className={S.head}>
              <TR role="row">
                <TH role="columnheader" className={cn(HEAD, "min-w-[140px]")}>
                  Patient / Payer
                </TH>
                <TH role="columnheader" className={cn(HEAD, "w-[1%]")}>
                  Bill
                </TH>
                <TH role="columnheader" numeric className={cn(HEAD, "w-[1%]")}>
                  Claimed / Bill Gross
                </TH>
                <TH role="columnheader" numeric className={cn(HEAD, "w-[1%]")}>
                  Settled / Disallowed
                </TH>
                <TH role="columnheader" numeric className={cn(HEAD, "w-[1%]")}>
                  Outstanding
                </TH>
                <TH role="columnheader" className={cn(HEAD, "w-[1%]")}>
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
                    {/* The payer and the policy number, a line under the identity (they had a column of their
                        own); the break before the separator lets the policy number go under the payer whole. */}
                    <span className="mt-[4px] block text-caption text-ink-2">
                      {r.payerName}{" "}
                      <span className="whitespace-nowrap tnum text-ink-3">· {r.policyNo ?? "No policy number"}</span>
                    </span>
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

                  {/* The claimed amount (or what is claimable), and the bill's gross under it. */}
                  <td role="cell" data-label="Claimed / Bill Gross" className={cell(cn(NUM, ROOMY), { label: true })}>
                    {r.claim ? (
                      <span className="block whitespace-nowrap font-semibold">{inr(r.recovery.claimed)}</span>
                    ) : (
                      <span className="block text-label italic text-ink-3">
                        <span className="whitespace-nowrap">{inr(r.claimable)}</span> claimable
                      </span>
                    )}
                    <span className={cn("mt-[2px] block whitespace-nowrap", FACT)}>{inr(r.gross)}</span>
                  </td>

                  {/* What the payer settled, and what it disallowed under it (red once above zero). */}
                  <td role="cell" data-label="Settled / Disallowed" className={cell(cn(NUM, ROOMY, "whitespace-nowrap"), { label: true })}>
                    <span className={cn("block", r.recovery.settled > 0 ? "font-semibold text-ok" : NIL)}>
                      {r.recovery.settled > 0 ? inr(r.recovery.settled) : "–"}
                    </span>
                    <span className={cn("mt-[2px] block", r.recovery.disallowed > 0 ? "font-semibold text-critical" : NIL)}>
                      {r.recovery.disallowed > 0 ? inr(r.recovery.disallowed) : "–"}
                    </span>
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

                  {/* Last in a stacked record, beside the status on a phone rather than under an empty slot. */}
                  <td role="cell" className={cell("col-span-1", { end: true })}>
                    <Link
                      href={`/insurance/claims/${r.encounterId}`}
                      className={buttonVariants({
                        variant:
                          !r.claim || r.claim.status === "submitted" || r.claim.status === "queried"
                            ? "primary"
                            : "secondary",
                        size: "sm",
                      })}
                      aria-label={`${claimAction(r)} ${r.patientName}, ${r.uhid}`}
                    >
                      {claimAction(r)}
                    </Link>
                  </td>
                </TR>
              ))}
            </TBody>
            <tfoot className={FOOT.foot}>
              <TR className={cn(FOOT.row, "hover:bg-transparent")}>
                <td colSpan={2} className={cn(FOOT.cell, SIDES, FOOT.title)}>
                  Recovery position across {rows.length} bill{rows.length === 1 ? "" : "s"}
                </td>
                <td data-label="Claimed" className={cn(FOOT.cell, SIDES, FOOT.figure, "whitespace-nowrap font-semibold")}>
                  {inr(pos.claimed)}
                </td>
                {/* The settled and disallowed totals, one over the other as the column has them; each its own
                    captioned figure in a stacked list. */}
                <td className={cn(FOOT.cell, SIDES, "contents @min-[860px]:table-cell @min-[860px]:text-right")}>
                  <span
                    data-label="Settled"
                    className={cn(FOOT.figure, "block whitespace-nowrap font-semibold text-ok")}
                  >
                    {inr(pos.settled)}
                  </span>
                  <span
                    data-label="Disallowed"
                    className={cn(FOOT.figure, "block whitespace-nowrap font-semibold text-critical @min-[860px]:mt-[2px]")}
                  >
                    {inr(pos.disallowed)}
                  </span>
                </td>
                <td data-label="Outstanding" className={cn(FOOT.cell, SIDES, FOOT.figure, "whitespace-nowrap font-semibold text-warn")}>
                  {inr(pos.outstanding)}
                </td>
                <td colSpan={2} className={cn(FOOT.cell, SIDES, "basis-full text-label text-ink-3 @min-[860px]:basis-auto")}>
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
