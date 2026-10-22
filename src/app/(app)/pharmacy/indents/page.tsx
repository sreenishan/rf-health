import Link from "next/link";
import { PackageCheck } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { issueIndent, raiseIndent } from "@/app/actions/pharmacy";
import { INDENT_STATUS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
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
import { DASH, Figure, RefusalNotice } from "../_lib/ui";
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
              Stock on Hand
            </Link>
          ) : undefined
        }
      />

      {rows.length > 0 && (
        <StatStrip>
          <Figure label="Open indents" value={open.length} tone={open.length ? "warn" : "ok"} />
          <Figure label="Units requested" value={unitsRequested} />
          <Figure
            label="Short on the shelf"
            value={shortfall}
            tone={shortfall > 0 ? "critical" : "ok"}
            note={shortfall > 0 ? "cannot be issued in full" : "all coverable"}
          />
          <Figure label="Issued" value={issued.length} note={`${issuedUnits} units`} />
          <Figure label="Issued value" value={inr(issuedValue)} />
        </StatStrip>
      )}

      {refused && (
        <Refusal
          code={refused as RefusalCode}
          rows={rows}
          indentId={Number(refusedIndent)}
          qty={Number(refusedQty)}
        />
      )}

      <div className="grid grid-cols-1 items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          {/* ── The store's queue ──────────────────────────────────────────── */}
          <Panel
            className={open.length ? "border-warn-border" : undefined}
            title={
              <div className="flex items-baseline gap-2">
                <h2 className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                  {open.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-warn" />}
                  Open Indents
                </h2>
                <span className="text-[11px] text-ink-3">
                  {open.length
                    ? "issued first-expiry-first-out from the batch shown"
                    : "nothing requested"}
                </span>
              </div>
            }
            bodyClassName="p-0"
          >
            {open.length === 0 ? (
              <EmptyState
                icon={<PackageCheck size={28} strokeWidth={1.5} />}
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
              <Table>
                <THead className="bg-warn-soft [&_th]:border-warn-border">
                  <TR>
                    <TH className="w-[132px]">Ward</TH>
                    <TH>Drug</TH>
                    <TH numeric className="w-[80px]">
                      Requested
                    </TH>
                    <TH numeric className="w-[78px]">
                      On Hand
                    </TH>
                    <TH className="w-[184px]">Issue From</TH>
                    <TH className="w-[104px]">Raised</TH>
                    <TH className="w-[152px]" />
                  </TR>
                </THead>
                <TBody>
                  {open.map((r) => (
                    <TR key={r.id} className="hover:bg-warn-soft/40">
                      <TD className="whitespace-nowrap font-medium">{r.ward.name}</TD>
                      <TD>
                        <div className="text-[12.5px] leading-tight">{r.drug.name}</div>
                        <div className="mt-0.5 text-[11px] leading-tight text-ink-3">
                          {r.drug.form}
                          {r.drug.strength ? ` · ${r.drug.strength}` : ""} ·{" "}
                          <span className="tnum">{inr(r.drug.unitRate)}</span> /{" "}
                          {unitNoun(r.drug.form, 1)}
                        </div>
                      </TD>
                      <TD numeric className="text-[13.5px] font-semibold">
                        {r.qtyRequested}
                      </TD>
                      <TD
                        numeric
                        className={
                          !r.stock || r.stock.onHand === 0
                            ? "font-semibold text-critical"
                            : r.stock.onHand < r.qtyRequested
                              ? "font-semibold text-warn"
                              : "text-ink-2"
                        }
                      >
                        {r.stock?.onHand ?? 0}
                      </TD>
                      <TD className="text-[11.5px] leading-tight">
                        {r.suggested ? (
                          <>
                            <span className="tnum font-medium text-ink">
                              {r.suggested.batch.batchNo}
                            </span>
                            <span className="block text-ink-3">
                              exp {fmtDate(r.suggested.batch.expiryAt)} ·{" "}
                              {r.suggested.batch.qtyOnHand} on shelf
                            </span>
                          </>
                        ) : (
                          <Badge tone="critical" dot>
                            Nothing issuable
                          </Badge>
                        )}
                      </TD>
                      <TD className="tnum whitespace-nowrap text-[12px] text-ink-2">
                        {fmtDate(r.requestedAt)}
                      </TD>
                      <TD>
                        {!canIssue ? (
                          <span className="block text-right text-[11.5px] text-ink-3">
                            Awaiting the store
                          </span>
                        ) : r.suggested ? (
                          <form action={issueIndent} className="flex items-center justify-end gap-1.5">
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
                              className="tnum w-[62px] shrink-0 px-1.5 text-right"
                            />
                            <SubmitButton size="sm">
                              Issue
                            </SubmitButton>
                          </form>
                        ) : (
                          <span className="block text-right text-[11.5px] text-ink-3">
                            Receive a batch first
                          </span>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
                <tfoot className="border-t-2 border-ink">
                  <TR className="hover:bg-transparent">
                    <TD
                      colSpan={2}
                      className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink"
                    >
                      {open.length} indent{open.length === 1 ? "" : "s"} open
                    </TD>
                    <TD numeric className="text-[13.5px] font-semibold text-warn">
                      {unitsRequested}
                    </TD>
                    <TD colSpan={4} />
                  </TR>
                </tfoot>
              </Table>
            )}
          </Panel>

          {/* ── What the store has already sent up ─────────────────────────── */}
          <Panel
            title={
              <div className="flex items-baseline gap-2">
                <h2 className="text-[12px] font-semibold text-ink">Issued to Wards</h2>
                <span className="text-[11px] text-ink-3">
                  {issued.length
                    ? "closed indents; an issue is never reversed or returned"
                    : "nothing issued yet"}
                </span>
              </div>
            }
            actions={
              issued.length ? (
                <span className="text-[11px] text-ink-3">
                  Value{" "}
                  <span className="tnum text-[13px] font-semibold text-ink">
                    {inr(issuedValue)}
                  </span>
                </span>
              ) : null
            }
            bodyClassName="p-0"
          >
            {issued.length === 0 ? (
              <p className="px-3 py-4 text-[12px] leading-relaxed text-ink-3">
                Nothing has gone up to a ward yet. Issuing an open indent above decrements the
                batch it came from and closes the indent at the quantity actually sent.
              </p>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH className="w-[132px]">Ward</TH>
                    <TH>Drug</TH>
                    <TH numeric className="w-[86px]">
                      Requested
                    </TH>
                    <TH numeric className="w-[72px]">
                      Issued
                    </TH>
                    <TH numeric className="w-[88px]">
                      Value
                    </TH>
                    <TH className="w-[150px]">Issued At</TH>
                    <TH className="w-[104px]">Status</TH>
                  </TR>
                </THead>
                <TBody>
                  {issued.map((r) => (
                    <TR key={r.id}>
                      <TD className="whitespace-nowrap font-medium">{r.ward.name}</TD>
                      <TD className="text-[12.5px]">
                        {r.drug.name}
                        {r.drug.strength ? (
                          <span className="text-ink-3"> · {r.drug.strength}</span>
                        ) : null}
                      </TD>
                      <TD numeric className="text-ink-2">
                        {r.qtyRequested}
                      </TD>
                      <TD numeric className="text-[13.5px] font-semibold">
                        {r.qtyIssued ?? DASH}
                      </TD>
                      <TD numeric className="text-[12.5px] text-ink-2">
                        {inr((r.qtyIssued ?? 0) * r.drug.unitRate)}
                      </TD>
                      <TD className="tnum whitespace-nowrap text-[12px] text-ink-2">
                        {fmtDateTime(r.issuedAt)}
                      </TD>
                      <TD>
                        <Badge tone="ok" dot>
                          {INDENT_STATUS[r.status as keyof typeof INDENT_STATUS] ?? r.status}
                        </Badge>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        </div>

        {/* ── The ward's end of the transaction ────────────────────────────── */}
        <aside className="sticky top-[68px] space-y-3">
          <Panel
            title={<h2 className="text-[12px] font-semibold text-ink">Raise an Indent</h2>}
            bodyClassName="px-[20px] pb-[16px] pt-[14px]"
          >
            {drugs.length === 0 || wards.length === 0 ? (
              <p className="text-[11.5px] leading-relaxed text-ink-3">
                An indent names a ward and a drug from the master, so nothing can be raised until
                the drug master carries an item.
              </p>
            ) : (
              <form action={raiseIndent} className="space-y-2.5">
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
                <p className="text-[11px] leading-snug text-ink-3">
                  The ward asks, the store issues. An indent moves requested → issued once and
                  stops there; ward stock is not billed to a patient.
                </p>
              </form>
            )}
          </Panel>
        </aside>
      </div>
    </>
  );
}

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
