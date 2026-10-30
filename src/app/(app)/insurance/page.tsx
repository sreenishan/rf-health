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
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { PILLS_WRAP_NARROW, STACK_660, STACK_660_FOOT, stackCell } from "@/components/ui/stacked-table";
import { RefUnits } from "@/components/nowrap-units";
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
 *
 * Seven columns, so the list is a table on every laptop: the payer and the
 * policy number are a line under the patient, the approved amount leads the
 * estimate under it, and the bill so far leads its bar against the approval.
 */

/** Cell text one step under the body size, for the facts beside the identity. */
const FACT = "text-label text-ink-2";
/** The quiet second line of a cell. */
const SUB = "mt-[2px] block text-caption text-ink-3 tnum";

/**
 * A table from 660px of card (STACK_660: a 768 tablet, every laptop, and the 1024 window with the labelled rail
 * kept open, about 679px with a scrollbar), stacked records on a phone. Four columns and the action: the stay (its
 * admission date and its day) is a fact on the identity's second line, the request's status is the last line of
 * its cell ("Diagnosis / Request No. / Status"), and two headings sit over two figures each. From 860px of card
 * the request number and the status keep to one line each; in a narrower card the status may take two lines and
 * the policy and request numbers break after a "/", so the list needs at most about 640px there.
 */
const S = STACK_660;
const FOOT = STACK_660_FOOT;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** A heading of two parts takes two lines where it must. */
const HEAD = "whitespace-normal";
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[660px]:py-[10px]";
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[660px]:text-right";

/** A stay's one action, named for the next step. */
function preauthAction(r: { preauth?: { status: string } | null }): string {
  if (!r.preauth) return "Raise Pre-auth";
  return r.preauth.status === "requested" ? "Record Decision" : "Open";
}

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
              <Link href="/insurance/claims" className={buttonVariants({ variant: "secondary" })}>
                Go to Claims
              </Link>
            }
          />
        ) : (
          // A table from a 768 tablet up, stacked records on a phone (STACK_660): the cover, the status and the
          // row's action never go behind a sideways scroll.
          <div className="@container">
          <Table role="table" aria-label="Cashless stays" className={S.table}>
            <THead role="rowgroup" className={S.head}>
              <TR role="row">
                <TH role="columnheader" className={cn(HEAD, "min-w-[140px]")}>
                  <span className="whitespace-nowrap">Patient /</span> Payer
                </TH>
                <TH role="columnheader" className={cn(HEAD, "min-w-[104px]")}>
                  <span className="whitespace-nowrap">Diagnosis /</span> Request <span className="whitespace-nowrap">No. /</span> Status
                </TH>
                <TH role="columnheader" numeric className={cn(HEAD, "w-[1%]")}>
                  <span className="whitespace-nowrap">Approved /</span> Estimated
                </TH>
                <TH role="columnheader" className={cn(HEAD, "w-[150px] min-w-[100px]")}>
                  Bill So <span className="whitespace-nowrap">Far /</span> Against Approval
                </TH>
                <TH role="columnheader" className="w-[1%]" srLabel="Action" />
              </TR>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map((r) => (
                <TR
                  key={r.encounterId}
                  role="row"
                  className={cn(S.row, r.cover.over && "bg-warn-soft/70 hover:bg-warn-soft")}
                >
                  <td role="cell" className={cell(ROOMY, { full: true })}>
                    {/* One identity cell (UI-06): the name opens the record; the UHID, the department and the
                        stay (its admission date and its day, which had a column of their own) under it. */}
                    <PatientCell
                      name={r.patientName}
                      href={`/patients/${r.patientId}`}
                      uhid={r.uhid}
                      department={r.department}
                      meta={
                        r.admittedAt ? (
                          <span className="tnum">
                            {fmtDate(r.admittedAt)} · {r.dischargedAt ? `${r.stayDays} bed-days` : `Day ${r.stayDays}`}
                          </span>
                        ) : (
                          "Not admitted"
                        )
                      }
                    />
                    {/* The payer and the policy number, a line under the identity (they had a column of their
                        own); the policy number may go under the payer, and break after a "/" in a narrow card. */}
                    <span className="mt-[4px] block text-caption text-ink-2">
                      {/* A no-break space: the "·" always ends the payer's line, never starts the next. */}
                      {r.payerName}{"\u00a0"}
                      <span className="tnum text-ink-3">
                        · {r.policyNo ? <RefUnits value={r.policyNo} /> : "No policy number"}
                      </span>
                    </span>
                  </td>

                  {/* The diagnosis, the request number under it, then the request's status (it had a column of its own):
                      one line from 860px of card, two lines where it must below. */}
                  <td
                    role="cell"
                    data-label="Diagnosis / Request No. / Status"
                    className={cell(cn(FACT, ROOMY, PILLS_WRAP_NARROW), { label: true })}
                  >
                    {/* Two lines, then the whole diagnosis in its tooltip (as the coding worklist's, UI-39). */}
                    <span
                      title={r.diagnosis ?? undefined}
                      className={cn("line-clamp-2", !r.diagnosis && "text-ink-3")}
                    >
                      {r.diagnosis ?? "No diagnosis recorded yet"}
                    </span>
                    <span className={SUB}>{r.preauth ? <RefUnits value={r.preauth.requestNo} whole /> : "Not yet requested"}</span>
                    <span className="mt-[6px] flex">
                      {r.preauth ? (
                        <PreauthBadge status={r.preauth.status} />
                      ) : (
                        <Badge tone="neutral" dot>
                          Not raised
                        </Badge>
                      )}
                    </span>
                  </td>

                  {/* The approved amount, and the estimate the request asked for under it. */}
                  <td
                    role="cell"
                    data-label="Approved / Estimated"
                    className={cell(cn(NUM, ROOMY, "whitespace-nowrap"), { label: true })}
                  >
                    <span className={cn("block", r.cover.approved === null ? "text-label text-ink-3" : "font-semibold")}>
                      {r.cover.approved === null ? "–" : inr(r.cover.approved)}
                    </span>
                    <span className={cn("mt-[2px] block", FACT)}>
                      {r.preauth ? inr(r.preauth.estimatedAmount) : <span className="text-ink-3">–</span>}
                    </span>
                  </td>

                  {/* The bill so far, then its bar and its words against the approval. */}
                  <td role="cell" data-label="Bill So Far / Against Approval" className={cell(ROOMY, { label: true })}>
                    <span className={cn("block whitespace-nowrap font-semibold tnum", r.cover.over && "text-warn")}>
                      {inr(r.bill.total)}
                    </span>
                    <CoverageBar approved={r.cover.approved} billed={r.bill.total} className="mt-[6px]" />
                    <span
                      className={cn(
                        "mt-[6px] block text-caption tnum",
                        r.cover.over ? "font-semibold text-warn" : "text-ink-3"
                      )}
                    >
                      {r.cover.approved === null ? (
                        "Nothing sanctioned"
                      ) : r.cover.over ? (
                        `Over by ${inr(r.cover.excess)}`
                      ) : (
                        <>
                          {/* The amount keeps its "left" on its line. */}
                          {`${r.cover.utilisation ?? 0}% used ·`}{" "}
                          <span className="whitespace-nowrap">{`${inr(r.cover.headroom)} left`}</span>
                        </>
                      )}
                    </span>
                  </td>

                  {/* Last in a stacked record: the full width of a phone record, and a row of its own from 480px, under
                      the three facts that follow the identity. */}
                  <td role="cell" className={cell("@min-[480px]:col-span-3", { end: true })}>
                    {/* Named for its row (the visible words first), as the coding worklist's Code is. */}
                    <Link
                      href={`/insurance/${r.encounterId}`}
                      aria-label={`${preauthAction(r)} ${r.patientName}, ${r.uhid}`}
                      className={buttonVariants({
                        variant: r.preauth && r.preauth.status !== "requested" ? "secondary" : "primary",
                        size: "sm",
                      })}
                    >
                      {preauthAction(r)}
                    </Link>
                  </td>
                </TR>
              ))}
            </TBody>
            <tfoot className={FOOT.foot}>
              <TR className={cn(FOOT.row, "hover:bg-transparent")}>
                <td colSpan={2} className={cn(FOOT.cell, FOOT.title)}>
                  Across {rows.length} cashless stay{rows.length === 1 ? "" : "s"}
                  {/* The position against the sanctions, under the title (it had the status column's room). */}
                  <span className="mt-[4px] block text-label font-normal normal-case tracking-normal">
                    {pos.overValue > 0 ? (
                      <span className="inline-flex items-center gap-[6px] font-semibold text-warn">
                        <TriangleAlert size={14} strokeWidth={2.25} aria-hidden className="shrink-0" />
                        {inr(pos.overValue)} billed beyond sanction
                      </span>
                    ) : (
                      <span className="text-ink-3">Every stay within its sanctioned amount</span>
                    )}
                  </span>
                </td>
                <td data-label="Approved" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold")}>
                  {inr(pos.approvedValue)}
                </td>
                {/* The bill so far, left-aligned as the column's own figures are. */}
                <td
                  data-label="Bill So Far"
                  className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold @min-[660px]:text-left")}
                >
                  {inr(pos.billedValue)}
                </td>
                <td className={cn(FOOT.cell, "hidden @min-[660px]:table-cell")} />
              </TR>
            </tfoot>
          </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
