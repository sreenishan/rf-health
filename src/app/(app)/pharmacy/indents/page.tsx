import Link from "next/link";
import { Boxes, ClipboardList, IndianRupee, Package, PackageCheck, PackageX } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { issueIndent, raiseIndent } from "@/app/actions/pharmacy";
import { INDENT_STATUS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_550, STACK_550_FOOT, STACK_660, stackCell } from "@/components/ui/stacked-table";
import { DateTimeUnits, RefUnits } from "@/components/nowrap-units";
import {
  getIndents,
  INDENT_REQUESTED,
  listDrugs,
  listWards,
  unitNoun,
  type IndentRow,
  type RefusalCode,
} from "../_lib/data";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { DASH, RefusalNotice } from "../_lib/ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

/**
 * The open queue shares the row with the rail from 1280px (about 583px left for it at 1280 with a scrollbar,
 * 743px at 1440), so it is a table from 550px of card (STACK_550, 8px cell sides under 700px) and stacked records
 * on a phone: the ward and the drug wrap (a drug's word longer than the column breaks inside it), two headings
 * take two lines, and the suggested batch may break after a "-", so it needs at most about 550px. The log, full
 * width under both, is a table from 660px (STACK_660: a 768 tablet, every laptop, the 1024 window with the
 * labelled rail kept open). The batch, the quantity, Issue and the status never go behind a sideways scroll.
 */
const S = STACK_550;
const FOOT = STACK_550_FOOT;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** The queue's cells sit on 10px of padding, from the top, in the table; a stacked record sets its own. */
const TOP = "@min-[550px]:py-[10px] @min-[550px]:align-top";
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[550px]:text-right";
const L = STACK_660;
const logCell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(L, o, className);
const LOG_NUM = "tnum tabular-nums @min-[660px]:text-right";

/**
 * Ward indents — the internal half of the store.
 *
 * A ward asks for stock and pharmacy issues it: requested → issued, and never
 * back. The nurse raising the request and the storekeeper fulfilling it work
 * the same screen from opposite ends, which is why the raise form sits in the
 * rail and the open queue takes the surface.
 *
 * Issuing here obeys exactly the rules the dispensing counter obeys — first
 * expiry first out, never more than the chosen batch holds, never an expired
 * batch — with the batch picked by the store rather than on screen, because
 * `ward_indent` has nowhere to record one.
 *
 * Presentation (Wave 5): the figures on the shared figure card; the open
 * queue's Issue From column holds the suggested batch and, under it, the
 * store's quantity and Issue (or why there is none), and the ward's row says
 * when it was raised under the ward, so the queue reads in a narrow column.
 * Test hooks kept: one row per indent holding the drug's name, the issue form
 * by its `indentId`, and the raise form by `qtyRequested`, its labels tied to
 * the controls.
 */
export default async function WardIndentsPage({
  searchParams,
}: {
  searchParams: Promise<{ refused?: string; indent?: string; qty?: string }>;
}) {
  const user = await requirePageAccess();
  await ensureSeeded();
  // Nurses raise indents here; only the store issues them or opens its stock.
  const canOpenStock = canAccess(user.role, "/pharmacy/stock");
  const canIssue = canAct(user.role, "issueIndent");

  const { refused, indent: refusedIndent, qty: refusedQty } = await searchParams;
  const now = new Date();
  const rows = await getIndents(now);
  const open = rows.filter((r) => r.status === INDENT_REQUESTED);
  // The issue history, latest issue first (owner, 30 Nov 2026).
  const at = (r: (typeof rows)[number]) => (r.issuedAt ?? r.requestedAt).getTime();
  const issued = rows.filter((r) => r.status !== INDENT_REQUESTED).sort((a, b) => at(b) - at(a) || b.id - a.id);

  const wards = await listWards();
  const drugs = await listDrugs();

  const unitsRequested = open.reduce((n, r) => n + r.qtyRequested, 0);
  const shortfall = open.filter((r) => !r.suggested || r.suggested.qty < r.qtyRequested).length;
  const issuedUnits = issued.reduce((n, r) => n + (r.qtyIssued ?? 0), 0);
  const issuedValue = issued.reduce((n, r) => n + (r.qtyIssued ?? 0) * r.drug.unitRate, 0);

  const figures: FigureCardItem[] = [
    { label: "Open indents", value: open.length, icon: ClipboardList, tone: open.length ? "warn" : "ok" },
    { label: "Units requested", value: unitsRequested, icon: Package },
    {
      label: "Short on the shelf",
      value: shortfall,
      icon: PackageX,
      tone: shortfall > 0 ? "critical" : "ok",
      note: shortfall > 0 ? "cannot be issued in full" : "all coverable",
    },
    { label: "Issued", value: issued.length, icon: PackageCheck, note: `${issuedUnits} units` },
    { label: "Issued value", value: inr(issuedValue), icon: IndianRupee },
  ];

  return (
    <>
      <PageHeader
        title="Ward Indents"
        subtitle={
          open.length
            ? "Stock requested by the wards, waiting to be issued from the store"
            : "No ward is waiting on the store"
        }
        actions={
          canOpenStock ? (
            <Link href="/pharmacy/stock" className={buttonVariants({ variant: "secondary" })}>
              <Boxes size={14} strokeWidth={2} aria-hidden />
              Stock on Hand
            </Link>
          ) : undefined
        }
      />

      {rows.length > 0 && <FigureCard label="Indent summary" figures={figures} size="md" />}

      {refused && (
        <Refusal
          code={refused as RefusalCode}
          rows={rows}
          indentId={Number(refusedIndent)}
          qty={Number(refusedQty)}
        />
      )}

      {/* UI-30: the rail sits beside the open queue from xl (1280px), so at 1440
          Raise an Indent is in view beside the queue, not under both tables;
          Issued to Wards runs the full width under them. Below xl the three
          stack: the queue, Raise an Indent, then the log. */}
      <div className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ── The store's queue ──────────────────────────────────────────── */}
        <Panel
          className={cn("min-w-0", open.length ? "border-warn-border" : undefined)}
          title="Open Indents"
          note={open.length ? "issued first-expiry-first-out from the batch shown" : "nothing requested"}
          bodyClassName="p-0"
        >
          {open.length === 0 ? (
            <EmptyState
              icon={<PackageCheck strokeWidth={1.75} />}
              title="No indent is open"
              message="Wards raise an indent when ward stock runs low. A raised indent appears here for the store to issue against."
              action={
                canOpenStock ? (
                  <Link href="/pharmacy/stock" className={buttonVariants({ variant: "secondary" })}>
                    Check Stock on Hand
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <div className="@container">
            <Table role="table" aria-label="Open indents" className={S.table}>
              <THead role="rowgroup" className={cn(S.head, "bg-warn-soft [&_th]:border-warn-border")}>
                <tr role="row">
                  <TH role="columnheader" className="min-w-[100px] whitespace-normal">
                    <span className="whitespace-nowrap">Ward /</span> Raised
                  </TH>
                  <TH role="columnheader" className="min-w-[112px]">
                    Drug
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%]">
                    Requested
                  </TH>
                  <TH role="columnheader" numeric className="w-[1%] whitespace-normal">
                    On Hand
                  </TH>
                  <TH role="columnheader" className="w-[1%] min-w-[150px]">
                    Issue From
                  </TH>
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {open.map((r) => (
                  <TR key={r.id} role="row" className={cn(S.row, "hover:bg-warn-soft/40")}>
                    <td role="cell" data-label="Ward / Raised" className={cell(TOP, { label: true })}>
                      <span className="block font-medium leading-[20px] text-ink">{r.ward.name}</span>
                      <span className={cn("block whitespace-nowrap tnum", NOTE)}>{fmtDate(r.requestedAt)}</span>
                    </td>
                    {/* The drug leads a stacked record (order applies to the grid only). */}
                    <td role="cell" className={cell(cn(TOP, "order-first @min-[550px]:order-none"), { full: true })}>
                      <span className="block font-medium leading-[20px] text-ink wrap-anywhere">{r.drug.name}</span>
                      <span className={cn("mt-[2px] block", NOTE)}>
                        {r.drug.form}
                        {r.drug.strength ? (
                          <>
                            {" "}·{" "}
                            <span className="whitespace-nowrap">{r.drug.strength}</span>
                          </>
                        ) : (
                          ""
                        )}{" "}
                        ·{" "}
                        <span className="tnum">{inr(r.drug.unitRate)}</span> / {unitNoun(r.drug.form, 1)}
                      </span>
                    </td>
                    <td role="cell" data-label="Requested" className={cell(cn(TOP, NUM, "font-semibold"), { label: true })}>
                      {r.qtyRequested}
                    </td>
                    <td
                      role="cell"
                      data-label="On Hand"
                      className={cell(
                        cn(
                          TOP,
                          NUM,
                          !r.stock || r.stock.onHand === 0
                            ? "font-semibold text-critical"
                            : r.stock.onHand < r.qtyRequested
                              ? "font-semibold text-warn"
                              : "text-ink-2"
                        ),
                        { label: true }
                      )}
                    >
                      {r.stock?.onHand ?? 0}
                    </td>
                    <td role="cell" data-label="Issue From" className={cell(TOP, { label: true, full: true })}>
                      {r.suggested ? (
                        <div className={NOTE}>
                          <span className="tnum font-medium text-ink">
                            <RefUnits value={r.suggested.batch.batchNo} sep="-" whole />
                          </span>
                          <span className="block">
                            <span className="whitespace-nowrap">exp {fmtDate(r.suggested.batch.expiryAt)} ·</span>{" "}
                            <span className="whitespace-nowrap">{r.suggested.batch.qtyOnHand} on shelf</span>
                          </span>
                        </div>
                      ) : (
                        <StatusPill tone="critical">Nothing issuable</StatusPill>
                      )}
                      <div className="mt-[8px]">
                        {!canIssue ? (
                          <span className={NOTE}>Awaiting the store</span>
                        ) : r.suggested ? (
                          <form action={issueIndent} className="flex items-center gap-[6px]">
                            <NoImplicitSubmit />
                            <input type="hidden" name="indentId" value={r.id} />
                            <Input
                              name="qty"
                              type="number"
                              min={1}
                              step={1}
                              required
                              defaultValue={r.suggested.qty}
                              aria-label={`Quantity to issue for ${r.drug.name}, ${r.ward.name}`}
                              className="tnum h-[30px] w-[62px] shrink-0 px-[6px] text-right text-label pointer-coarse:h-[40px]"
                            />
                            <SubmitButton size="sm" aria-label={`Issue ${r.drug.name}, ${r.ward.name}`}>
                              Issue
                            </SubmitButton>
                          </form>
                        ) : (
                          <span className={NOTE}>Receive a batch first</span>
                        )}
                      </div>
                    </td>
                  </TR>
                ))}
              </TBody>
              <tfoot className={FOOT.foot}>
                <tr className={FOOT.row}>
                  <td colSpan={2} className={cn(FOOT.cell, FOOT.title)}>
                    {open.length} indent{open.length === 1 ? "" : "s"} open
                  </td>
                  <td data-label="Requested" className={cn(FOOT.cell, FOOT.figure, "font-semibold text-warn")}>
                    {unitsRequested}
                  </td>
                  <td colSpan={2} className={cn(FOOT.cell, "hidden @min-[550px]:table-cell")} />
                </tr>
              </tfoot>
            </Table>
            </div>
          )}
        </Panel>

        {/* ── The ward's end of the transaction ────────────────────────────── */}
        <aside data-pharmacy-rail className="min-w-0 space-y-stack">
          <Panel title="Raise an Indent" bodyClassName="px-gutter-sm pb-[18px] pt-[16px] sm:px-gutter">
            {drugs.length === 0 || wards.length === 0 ? (
              <p className="text-body-sm text-ink-3">
                An indent names a ward and a drug from the master, so nothing can be raised until
                the drug master carries an item.
              </p>
            ) : (
              <form action={raiseIndent} className="space-y-[14px]">
                <SubmissionToken />
                <div>
                  <Label htmlFor="indent-ward">Ward</Label>
                  {/* Nothing chosen for the ward (UI-14): ward and drug are picked. */}
                  <Select id="indent-ward" name="wardId" required defaultValue="">
                    <option value="" disabled>
                      Choose a ward…
                    </option>
                    {wards.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="indent-drug">Drug</Label>
                  <Select id="indent-drug" name="drugId" required defaultValue="">
                    <option value="" disabled>
                      Choose a drug…
                    </option>
                    {drugs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                        {d.strength ? ` ${d.strength}` : ""} · {d.form}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="indent-quantity">Quantity</Label>
                  <Input
                    id="indent-quantity"
                    name="qtyRequested"
                    type="number"
                    min={1}
                    step={1}
                    required
                    className="tnum text-right"
                  />
                </div>
                <SubmitButton className="w-full">
                  Raise Indent
                </SubmitButton>
                <p className="text-caption text-ink-3">
                  The ward asks, the store issues. An indent moves requested → issued once and
                  stops there. An indent is not billed to a patient; an item the ward keeps is added to
                  its Ward Stock when issued, and a dose given from it there is charged to the patient.
                </p>
              </form>
            )}
          </Panel>
        </aside>

        {/* ── What the store has already sent up ─────────────────────────── */}
        <Panel
          className="min-w-0 xl:col-span-2"
          title="Issued to Wards"
          note={issued.length ? "closed indents; an issue is never reversed or returned" : "nothing issued yet"}
          actions={
            issued.length ? (
              <span className="text-label text-ink-3">
                Value <span className="tnum text-body-sm font-semibold text-ink">{inr(issuedValue)}</span>
              </span>
            ) : null
          }
          bodyClassName="p-0"
        >
          {issued.length === 0 ? (
            <EmptyState
              variant="line"
              title="Nothing has gone up to a ward yet. Issuing an open indent above decrements the batch it came from and closes the indent at the quantity actually sent."
            />
          ) : (
            <div className="@container">
              <Table role="table" aria-label="Indents issued to wards" className={L.table}>
                <THead role="rowgroup" className={L.head}>
                  <tr role="row">
                    <TH role="columnheader" className="min-w-[100px]">
                      Ward
                    </TH>
                    <TH role="columnheader" className="min-w-[130px]">
                      Drug
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%]">
                      Requested
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%]">
                      Issued
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%]">
                      Value
                    </TH>
                    <TH role="columnheader" className="w-[1%]">
                      Issued At
                    </TH>
                    <TH role="columnheader" className="w-[1%]">
                      Status
                    </TH>
                  </tr>
                </THead>
                <TBody role="rowgroup" className={L.body}>
                  {issued.map((r) => (
                    <TR key={r.id} role="row" className={L.row}>
                      <td role="cell" data-label="Ward" className={logCell("font-medium", { label: true })}>
                        {r.ward.name}
                      </td>
                      {/* The drug leads a stacked record (order applies to the grid only). */}
                      <td role="cell" className={logCell("order-first text-body-sm @min-[660px]:order-none", { full: true })}>
                        {r.drug.name}
                        {r.drug.strength ? (
                          <span className="text-ink-3">
                            <span className="whitespace-nowrap">{"\u00a0"}·</span>{" "}
                            <span className="whitespace-nowrap">{r.drug.strength}</span>
                          </span>
                        ) : null}
                      </td>
                      <td role="cell" data-label="Requested" className={logCell(cn(LOG_NUM, "text-ink-2"), { label: true })}>
                        {r.qtyRequested}
                      </td>
                      <td role="cell" data-label="Issued" className={logCell(cn(LOG_NUM, "font-semibold"), { label: true })}>
                        {r.qtyIssued ?? DASH}
                      </td>
                      <td role="cell" data-label="Value" className={logCell(cn(LOG_NUM, "whitespace-nowrap text-label text-ink-2"), { label: true })}>
                        {inr((r.qtyIssued ?? 0) * r.drug.unitRate)}
                      </td>
                      <td
                        role="cell"
                        data-label="Issued At"
                        className={logCell("text-label tnum text-ink-2 @min-[860px]:whitespace-nowrap", { label: true })}
                      >
                        <DateTimeUnits at={r.issuedAt} />
                      </td>
                      <td role="cell" data-label="Status" className={logCell(undefined, { label: true })}>
                        <StatusPill tone="ok">
                          {INDENT_STATUS[r.status as keyof typeof INDENT_STATUS] ?? r.status}
                        </StatusPill>
                      </td>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

/** The quiet caption line under a row's main fact. */
const NOTE = "text-caption text-ink-3";

/** What the store would not do, and why. */
function Refusal({
  code,
  rows,
  indentId,
  qty,
}: {
  code: RefusalCode;
  rows: IndentRow[];
  indentId: number;
  qty: number;
}) {
  const indent = rows.find((r) => r.id === indentId);
  const drugName = indent?.drug.name ?? "That drug";
  const unit = indent ? unitNoun(indent.drug.form) : "units";
  const batch = indent?.suggested?.batch;

  if (code === "stock" && batch) {
    return (
      <RefusalNotice title={`Batch ${batch.batchNo} holds only ${batch.qtyOnHand} ${unit}`}>
        {qty} were asked for, so nothing left the store and the indent is still open. Issue the{" "}
        {batch.qtyOnHand} this batch holds, or receive a fresh batch of {drugName} first.
      </RefusalNotice>
    );
  }

  if (code === "gone") {
    return (
      <RefusalNotice title="That batch was drawn down while this screen was open">
        The counter issued from it first, so nothing left the store and the indent is still open.
        The quantities below are current. Issue again.
      </RefusalNotice>
    );
  }

  return (
    <RefusalNotice title={`Nothing issuable of ${drugName}`}>
      Every batch is either empty or past its expiry date, and expired stock is never issued.
      Receive a batch into the store, then issue this indent.
    </RefusalNotice>
  );
}
