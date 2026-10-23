import Link from "next/link";
import { Boxes, ClipboardList, IndianRupee, Package, PackageCheck, PackageX } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { issueIndent, raiseIndent } from "@/app/actions/pharmacy";
import { INDENT_STATUS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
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
  const issued = rows.filter((r) => r.status !== INDENT_REQUESTED);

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
              message="Wards raise an indent when ward stock runs low. Raise one on the right and it appears here for the store to issue against."
              action={
                canOpenStock ? (
                  <Link href="/pharmacy/stock" className={buttonVariants({ variant: "primary" })}>
                    Check stock on hand
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <Table aria-label="Open indents">
              <THead className="bg-warn-soft [&_th]:border-warn-border">
                <tr>
                  <TH className="w-[1%]">Ward / Raised</TH>
                  <TH className="min-w-[160px]">Drug</TH>
                  <TH numeric className="w-[1%]">
                    Requested
                  </TH>
                  <TH numeric className="w-[1%]">
                    On Hand
                  </TH>
                  <TH className="w-[1%] min-w-[168px]">Issue From</TH>
                </tr>
              </THead>
              <TBody>
                {open.map((r) => (
                  <TR key={r.id} className="hover:bg-warn-soft/40">
                    <TD className="py-[10px] align-top">
                      <span className="block whitespace-nowrap font-medium leading-[20px] text-ink">{r.ward.name}</span>
                      <span className={cn("block tnum", NOTE)}>{fmtDate(r.requestedAt)}</span>
                    </TD>
                    <TD className="py-[10px] align-top">
                      <span className="block font-medium leading-[20px] text-ink">{r.drug.name}</span>
                      <span className={cn("mt-[2px] block", NOTE)}>
                        {r.drug.form}
                        {r.drug.strength ? ` · ${r.drug.strength}` : ""} ·{" "}
                        <span className="tnum">{inr(r.drug.unitRate)}</span> / {unitNoun(r.drug.form, 1)}
                      </span>
                    </TD>
                    <TD numeric className="py-[10px] align-top font-semibold">
                      {r.qtyRequested}
                    </TD>
                    <TD
                      numeric
                      className={cn(
                        "py-[10px] align-top",
                        !r.stock || r.stock.onHand === 0
                          ? "font-semibold text-critical"
                          : r.stock.onHand < r.qtyRequested
                            ? "font-semibold text-warn"
                            : "text-ink-2"
                      )}
                    >
                      {r.stock?.onHand ?? 0}
                    </TD>
                    <TD className="py-[10px] align-top">
                      {r.suggested ? (
                        <div className={NOTE}>
                          <span className="tnum font-medium text-ink">{r.suggested.batch.batchNo}</span>
                          <span className="block">
                            exp {fmtDate(r.suggested.batch.expiryAt)} · {r.suggested.batch.qtyOnHand} on shelf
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
                              aria-label={`Quantity to issue for ${r.drug.name}`}
                              className="tnum h-[30px] w-[62px] shrink-0 px-[6px] text-right text-label pointer-coarse:h-[40px]"
                            />
                            <SubmitButton size="sm">Issue</SubmitButton>
                          </form>
                        ) : (
                          <span className={NOTE}>Receive a batch first</span>
                        )}
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
              <tfoot className="border-t-2 border-ink">
                <tr>
                  <TD colSpan={2} className="text-micro font-semibold uppercase tracking-[0.06em] text-ink">
                    {open.length} indent{open.length === 1 ? "" : "s"} open
                  </TD>
                  <TD numeric className="font-semibold text-warn">
                    {unitsRequested}
                  </TD>
                  <TD colSpan={2} />
                </tr>
              </tfoot>
            </Table>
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
                  stops there; ward stock is not billed to a patient.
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
            <Table aria-label="Indents issued to wards">
              <THead>
                <tr>
                  <TH className="w-[1%]">Ward</TH>
                  <TH className="min-w-[160px]">Drug</TH>
                  <TH numeric className="w-[1%]">
                    Requested
                  </TH>
                  <TH numeric className="w-[1%]">
                    Issued
                  </TH>
                  <TH numeric className="w-[1%]">
                    Value
                  </TH>
                  <TH className="w-[1%]">Issued At</TH>
                  <TH className="w-[1%]">Status</TH>
                </tr>
              </THead>
              <TBody>
                {issued.map((r) => (
                  <TR key={r.id}>
                    <TD className="whitespace-nowrap font-medium">{r.ward.name}</TD>
                    <TD className="text-body-sm">
                      {r.drug.name}
                      {r.drug.strength ? <span className="text-ink-3"> · {r.drug.strength}</span> : null}
                    </TD>
                    <TD numeric className="text-ink-2">
                      {r.qtyRequested}
                    </TD>
                    <TD numeric className="font-semibold">
                      {r.qtyIssued ?? DASH}
                    </TD>
                    <TD numeric className="whitespace-nowrap text-label text-ink-2">
                      {inr((r.qtyIssued ?? 0) * r.drug.unitRate)}
                    </TD>
                    <TD className="whitespace-nowrap text-label tnum text-ink-2">{fmtDateTime(r.issuedAt)}</TD>
                    <TD>
                      <StatusPill tone="ok">
                        {INDENT_STATUS[r.status as keyof typeof INDENT_STATUS] ?? r.status}
                      </StatusPill>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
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
