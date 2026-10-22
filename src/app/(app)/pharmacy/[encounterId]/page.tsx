import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, PackageX } from "lucide-react";
import { getBillingContext, STATUS_BILLED } from "@/lib/billing";
import { dispenseLine, mapPrescriptionDrug } from "@/app/actions/pharmacy";
import { DRUG_FORMS } from "@/lib/constants";
import type { Drug } from "@/lib/db";
import { inr } from "@/lib/money";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { PatientHeader } from "@/components/patient-header";
import {
  drugLabel,
  getEncounterDispensing,
  unitNoun,
  type DispenseLine,
  type RefusalCode,
} from "../_lib/data";
import { batchOptionLabel, DASH, Figure, RailList, RailRow, RefusalNotice } from "../_lib/ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * The dispensing sheet for one encounter.
 *
 * Same shape as the billing desk's posting screen, because it is the same kind
 * of job: a work surface on the left where lines are worked off one at a time,
 * and an instrument on the right showing what that work is doing to the
 * patient's bill. Each line carries its own batch picker, defaulted to the
 * nearest-expiry batch that still has stock.
 *
 * Nothing on this page decides what may be issued — `pickBatch` in ../_lib/data
 * chooses the batch and the server action re-checks both guards against the
 * shelf as it actually is at the moment of issue.
 *
 * Each line is issued only from the stock item it names: the drug-master item
 * the prescriber chose, or, for an older or free-text line, the item a
 * pharmacist chose for it here (shown with who chose it and when). Until then
 * the line offers no batch at all; nothing is matched by name.
 */
export default async function DispensePage({
  params,
  searchParams,
}: {
  params: Promise<{ encounterId: string }>;
  searchParams: Promise<{ refused?: string; rx?: string; batch?: string; qty?: string }>;
}) {
  const user = await requirePageAccess();
  const { encounterId: raw } = await params;
  const { refused, rx: refusedRx, batch: refusedBatch, qty: refusedQty } = await searchParams;
  const encounterId = parseId(raw);
  if (!encounterId) notFound();

  const ctx = await getBillingContext(encounterId);
  if (!ctx) notFound();

  const { encounter: enc, patient, consultant, payer } = ctx;
  const sheet = await getEncounterDispensing(encounterId);
  const isBilled = enc.status === STATUS_BILLED;
  const done = sheet.qtyOutstanding === 0;
  // Issuing and choosing stock items are the pharmacy's; anyone else (the
  // administrator, D-09) reads the prescription and what went out.
  const issues = canAct(user.role, "dispenseLine");
  const maps = canAct(user.role, "mapPrescriptionDrug");

  // Drugs on this prescription the store is short of or is about to lose to
  // expiry — the only stock facts that belong on a dispensing screen.
  const notes = sheet.lines
    .filter((l) => l.stock && (l.stock.belowReorder || l.stock.expiringQty > 0 || l.stock.expiredQty > 0))
    .filter((l, i, all) => all.findIndex((o) => o.stock?.drug.id === l.stock?.drug.id) === i);

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/pharmacy" className="hover:text-accent hover:underline">
            Dispensing
          </Link>
        }
        title="Dispense Medicines"
        subtitle={
          <>
            {enc.type.toUpperCase()} · {enc.department} · {consultant.name} · Encounter #{enc.id}
          </>
        }
        actions={
          // Only to a role that may open the billing screen (GAP-201): not the pharmacy.
          canAccess(user.role, `/billing/${encounterId}`) ? (
            <Link
              href={`/billing/${encounterId}`}
              className={buttonVariants({ variant: "secondary" })}
            >
              Open Bill
            </Link>
          ) : undefined
        }
      />

      <PatientHeader patient={patient} right={<StatusBadge status={enc.status} />} />

      <ReadOnlyNotice show={!issues && !maps} />

      {refused && (
        <Refusal
          code={refused as RefusalCode}
          lines={sheet.lines}
          rxId={Number(refusedRx)}
          batchId={Number(refusedBatch)}
          qty={Number(refusedQty)}
        />
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px] items-start gap-4">
        {/* ── Work surface ─────────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-4">
          {isBilled && (
            <Panel bodyClassName="px-[20px] py-[14px]">
              <p className="flex items-center gap-2 text-[12.5px] text-ink-2">
                <CheckCircle2 size={15} strokeWidth={2} className="shrink-0 text-ok" />
                This encounter has been billed. Medicines are not issued against a closed bill; the
                lines below are the record of what was prescribed and what went out.
              </p>
            </Panel>
          )}

          <Panel
            className={!done && !isBilled ? "border-warn-border" : undefined}
            title={
              <div className="flex items-baseline gap-2">
                <h2 className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                  {!done && !isBilled && <span className="h-1.5 w-1.5 rounded-full bg-warn" />}
                  Prescription
                </h2>
                <span className="text-[11px] text-ink-3">
                  {done
                    ? `all ${sheet.lines.length} line${sheet.lines.length === 1 ? "" : "s"} fully issued`
                    : `${sheet.linesOutstanding} of ${sheet.lines.length} line${sheet.lines.length === 1 ? "" : "s"} still to issue`}
                </span>
              </div>
            }
            actions={
              !done ? (
                <span className="tnum text-[13px] font-semibold text-warn">
                  {sheet.qtyOutstanding} units due
                </span>
              ) : (
                <Badge tone="ok" dot>
                  Complete
                </Badge>
              )
            }
            bodyClassName="p-0"
          >
            <Table>
              <THead className={!done && !isBilled ? "bg-warn-soft [&_th]:border-warn-border" : ""}>
                <TR>
                  <TH>Drug · dose, frequency, duration</TH>
                  <TH numeric className="w-[52px]">
                    Rx
                  </TH>
                  <TH numeric className="w-[58px]">
                    Issued
                  </TH>
                  <TH numeric className="w-[52px]">
                    Due
                  </TH>
                  <TH className="w-[336px]">{issues ? "Issue from batch" : "Issue"}</TH>
                </TR>
              </THead>
              <TBody>
                {sheet.lines.map((line) => (
                  <TR key={line.rx.id} className="align-top">
                    <TD className="py-2">
                      <div className="text-[13px] font-medium leading-tight text-ink">
                        {line.rx.drugName}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-tight text-ink-3">
                        {line.rx.dose} · {line.rx.frequency} · {line.rx.duration}
                      </div>
                      <LineIdentity line={line} />
                    </TD>
                    <TD numeric className="text-ink-2">
                      {line.rx.quantity}
                      {line.source === "prescribed" && line.drug ? (
                        <span className="block text-[10.5px] font-normal text-ink-3">
                          {unitNoun(line.drug.form, line.rx.quantity)}
                        </span>
                      ) : (
                        // Written without a drug-master item, so in no stated
                        // unit: a stock item chosen later does not supply one.
                        <span className="block text-[10.5px] font-normal leading-tight text-ink-3">
                          unit not stated by prescriber
                        </span>
                      )}
                    </TD>
                    <TD numeric className={line.dispensed > 0 ? "font-medium text-ok" : ""}>
                      {line.dispensed > 0 ? line.dispensed : DASH}
                    </TD>
                    <TD
                      numeric
                      className={
                        line.outstanding > 0 ? "text-[13.5px] font-semibold text-warn" : ""
                      }
                    >
                      {line.outstanding > 0 ? line.outstanding : DASH}
                    </TD>
                    <TD className="py-2">
                      <IssueControl
                        line={line}
                        drugs={sheet.drugs}
                        encounterId={encounterId}
                        disabled={isBilled}
                        canIssue={issues}
                        canMap={maps}
                      />
                    </TD>
                  </TR>
                ))}
              </TBody>
              <tfoot className="border-t-2 border-ink">
                <TR className="hover:bg-transparent">
                  <TD className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink">
                    Total units
                  </TD>
                  <TD numeric className="font-semibold">
                    {sheet.qtyPrescribed}
                  </TD>
                  <TD numeric className="font-semibold text-ok">
                    {sheet.qtyDispensed}
                  </TD>
                  <TD numeric className="font-semibold text-warn">
                    {sheet.qtyOutstanding}
                  </TD>
                  <TD />
                </TR>
              </tfoot>
            </Table>
          </Panel>

          {/* ── What has gone out ──────────────────────────────────────────── */}
          <Panel
            title={
              <div className="flex items-baseline gap-2">
                <h2 className="text-[12px] font-semibold text-ink">Issued</h2>
                <span className="text-[11px] text-ink-3">
                  {sheet.issues.length
                    ? "each issue decremented its batch and posted a Pharmacy line to the bill"
                    : "nothing issued yet"}
                </span>
              </div>
            }
            actions={
              sheet.issues.length ? (
                <span className="text-[11px] text-ink-3">
                  Charged{" "}
                  <span className="tnum text-[13px] font-semibold text-ink">
                    {inr(sheet.issuedValue)}
                  </span>
                </span>
              ) : null
            }
            bodyClassName="p-0"
          >
            {sheet.issues.length === 0 ? (
              <p className="px-3 py-4 text-[12px] leading-relaxed text-ink-3">
                {issues
                  ? "Choose a batch on a line above and issue against it. The batch quantity falls by exactly what goes out, the issue is recorded here, and a Pharmacy line at the drug's unit rate lands on this patient's bill."
                  : "Nothing issued yet. The pharmacy issues each line from a batch, and every issue is listed here."}
              </p>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH className="w-[150px]">Issued</TH>
                    <TH>Drug</TH>
                    <TH className="w-[190px]">Batch</TH>
                    <TH numeric className="w-[56px]">
                      Qty
                    </TH>
                    <TH numeric className="w-[78px]">
                      Rate
                    </TH>
                    <TH numeric className="w-[96px]">
                      Amount
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {sheet.issues.map((i) => (
                    <TR key={i.id}>
                      <TD className="tnum whitespace-nowrap text-[12px] text-ink-2">
                        {fmtDateTime(i.dispensedAt)}
                      </TD>
                      <TD className="text-[12.5px]">{i.drugName}</TD>
                      <TDCode className="whitespace-nowrap">
                        {i.batchNo ?? "–"}
                        {i.expiryAt && <span className="text-ink-3"> · exp {fmtDate(i.expiryAt)}</span>}
                      </TDCode>
                      <TD numeric className="font-medium">
                        {i.qty}
                      </TD>
                      <TD numeric className="text-[12px] text-ink-2">
                        {inr(i.rate)}
                      </TD>
                      <TD numeric className="text-[13px] font-semibold">
                        {inr(i.amount)}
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
                      Charged to this bill as Pharmacy
                    </TD>
                    <TD numeric className="text-[14px] font-semibold">
                      {inr(sheet.issuedValue)}
                    </TD>
                  </TR>
                </tfoot>
              </Table>
            )}
          </Panel>
        </div>

        {/* ── The instrument ───────────────────────────────────────────────── */}
        <aside className="space-y-3">
          <Panel
            title={<h2 className="text-[12px] font-semibold text-ink">Counter</h2>}
            actions={
              done ? (
                <Badge tone="ok" dot>
                  Nothing due
                </Badge>
              ) : (
                <Badge tone="warn" dot>
                  {sheet.linesOutstanding} to issue
                </Badge>
              )
            }
            bodyClassName="px-[20px] pb-[16px] pt-[14px]"
          >
            <Figure
              label="Units still to issue"
              value={sheet.qtyOutstanding}
              size="xl"
              tone={sheet.qtyOutstanding > 0 ? "warn" : "ok"}
              note={`of ${sheet.qtyPrescribed} prescribed across ${sheet.lines.length} line${sheet.lines.length === 1 ? "" : "s"}`}
            />
            <div className="mt-3 border-t border-line pt-1.5">
              <RailList>
                <RailRow label="Units issued" value={sheet.qtyDispensed} />
                <RailRow
                  label="Lines outstanding"
                  value={`${sheet.linesOutstanding} of ${sheet.lines.length}`}
                  tone={sheet.linesOutstanding > 0 ? "warn" : "default"}
                />
                <RailRow label="Issues recorded" value={sheet.issues.length} />
              </RailList>
            </div>
          </Panel>

          {/* ── Where the money goes ───────────────────────────────────────── */}
          <Panel title="Charge & Payer" bodyClassName="px-[20px] py-[4px]">
            <RailList>
              <RailRow label="Pharmacy charged" value={inr(sheet.issuedValue)} />
              <RailRow label="Payer" value={payer.name} />
              <RailRow
                label="Patient co-pay"
                value={`${payer.copayPercent}%`}
                tone={payer.copayPercent >= 100 ? "default" : "warn"}
              />
              <RailRow label="Policy no." value={ctx.policyNo ?? "–"} />
            </RailList>
            <p className="border-t border-line py-2 text-[11px] leading-relaxed text-ink-3">
              Issuing posts a Pharmacy line to this encounter&apos;s bill at the drug&apos;s unit
              rate, split between {payer.name} and the patient on the same co-pay terms as every
              other line.
            </p>
          </Panel>

          {/* ── Stock facts about these drugs ──────────────────────────────── */}
          {notes.length > 0 && (
            <Panel title="Stock Notes" bodyClassName="px-[20px] py-[4px]">
              <RailList>
                {notes.map((l) => {
                  const s = l.stock!;
                  return (
                    <RailRow
                      key={s.drug.id}
                      wrap="label"
                      label={s.drug.name}
                      value={
                        s.outOfStock
                          ? "Out of stock"
                          : s.belowReorder
                            ? `${s.onHand} left · reorder ${s.drug.reorderLevel}`
                            : s.expiringQty > 0
                              ? `${s.expiringQty} expiring soon`
                              : `${s.expiredQty} expired`
                      }
                      tone={s.outOfStock ? "critical" : s.belowReorder ? "critical" : "warn"}
                    />
                  );
                })}
              </RailList>
              <div className="border-t border-line py-2">
                <Link
                  href="/pharmacy/stock"
                  className="text-[11.5px] text-ink-3 hover:text-accent hover:underline"
                >
                  Open stock on hand →
                </Link>
              </div>
            </Panel>
          )}
        </aside>
      </div>
    </>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * The issue control
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Which stock item a line is issued from, said under the prescribed text: the
 * prescriber's drug-master item, the item a pharmacist chose (with who and
 * when), or that none has been chosen yet. Always the master's own name and
 * strength, so a difference from what was written is visible before issue.
 */
function LineIdentity({ line }: { line: DispenseLine }) {
  const rate = line.drug ? (
    <>
      {" · "}
      {line.drug.form} @ <span className="tnum">{inr(line.drug.unitRate)}</span> / {unitNoun(line.drug.form, 1)}
    </>
  ) : null;

  if (line.source === "prescribed" && line.drug) {
    if (line.masterChanged) {
      return (
        <div className="mt-1 space-y-1 text-[11px] leading-tight text-ink-3">
          <Badge tone="critical" dot>
            Drug-master item changed since prescribing
          </Badge>
          <p>
            Its item now reads <span className="font-medium text-ink-2">{line.masterChanged}</span>. Nothing is
            issued against this line; ask the prescriber to prescribe it again from the drug list.
          </p>
        </div>
      );
    }
    return (
      <div className="mt-1 text-[11px] leading-tight text-ink-3">
        Prescribed from the drug master: <span className="font-medium text-ink-2">{drugLabel(line.drug)}</span>
        {rate}
      </div>
    );
  }

  if (line.source === "mapped" && line.drug) {
    return (
      <div className="mt-1 text-[11px] leading-tight text-ink-3">
        Stock item: <span className="font-medium text-ink-2">{drugLabel(line.drug)}</span>
        {rate}
        <span className="block">
          Chosen by {line.mappedBy ?? "a user not recorded"}
          {line.mappedAt && <span className="tnum"> · {fmtDateTime(line.mappedAt)}</span>}
        </span>
      </div>
    );
  }

  // No stock item chosen. What went out before stock items were recorded on
  // prescriptions is said as it was issued; anything still due needs a choice.
  return (
    <>
      {line.dispensed > 0 && line.issues[0] && (
        <div className="mt-1 text-[11px] leading-tight text-ink-3">
          Issued as <span className="font-medium text-ink-2">{line.issues[0].drugName}</span>, before stock items
          were recorded on prescriptions.
        </div>
      )}
      {line.outstanding > 0 && (
        <div className="mt-1">
          <Badge tone="warn" dot>
            No stock item chosen
          </Badge>
        </div>
      )}
    </>
  );
}

/** The drug master grouped by form, in the order the pad lists forms. */
function byForm(drugs: Drug[]): { form: string; items: Drug[] }[] {
  const known = DRUG_FORMS.filter((f) => drugs.some((d) => d.form === f)) as string[];
  const other = [...new Set(drugs.map((d) => d.form))].filter((f) => !known.includes(f)).sort();
  return [...known, ...other].map((form) => ({ form, items: drugs.filter((d) => d.form === form) }));
}

/**
 * The pharmacist's choice of stock item for a line that has none (or, before
 * anything is issued, a change of that choice with a reason). Starts unchosen.
 * The one drug-master item that is exactly the prescribed drug, if there is
 * one, is listed first and named in the note; it is never chosen for them.
 */
function StockItemForm({
  line,
  drugs,
  encounterId,
  change,
}: {
  line: DispenseLine;
  drugs: Drug[];
  encounterId: number;
  change: boolean;
}) {
  const exact = change ? null : line.exactCandidate;
  return (
    <form action={mapPrescriptionDrug} className="space-y-1.5">
      <input type="hidden" name="encounterId" value={encounterId} />
      <input type="hidden" name="prescriptionId" value={line.rx.id} />
      <Select
        name="drugId"
        defaultValue=""
        required
        aria-label={`Stock item for ${line.rx.drugName}`}
        className="text-[12px]"
      >
        <option value="" disabled>
          {change ? "Choose the new stock item…" : "Choose the stock item…"}
        </option>
        {exact && (
          <optgroup label="Same name, form and strength">
            <option value={exact.id}>{drugLabel(exact)}</option>
          </optgroup>
        )}
        {byForm(drugs).map((g) => (
          <optgroup key={g.form} label={g.form}>
            {g.items.map((d) => (
              <option key={d.id} value={d.id}>
                {drugLabel(d)}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
      {change && (
        <div>
          <Label htmlFor={`stock-item-reason-${line.rx.id}`}>Reason for the change</Label>
          <Input
            id={`stock-item-reason-${line.rx.id}`}
            name="reason"
            required
            maxLength={200}
            autoComplete="off"
            className="text-[12px]"
          />
        </div>
      )}
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-[11px] leading-snug text-ink-3">
          {change
            ? "Allowed until something is issued. The change and its reason go to the audit trail."
            : exact
              ? `Same name, form and strength in the drug master: ${drugLabel(exact)}. Check it against the prescription before choosing.`
              : "No drug-master item has this exact name, form and strength. Choose one only if it is exactly the prescribed drug; otherwise it is dispensed outside."}
        </p>
        <SubmitButton size="sm" variant="secondary" className="shrink-0">
          {change ? "Change item" : "Use this item"}
        </SubmitButton>
      </div>
    </form>
  );
}

/**
 * One line's control, in the one state that line is actually in: issuable,
 * nothing left to issue, no stock item chosen yet, or no stock to issue from.
 * The batch picker lists only batches of the line's own stock item, defaults to
 * `line.suggested` (nearest expiry, still in date, still holding something),
 * and keeps expired batches at the bottom of the list where the guard refuses
 * them out loud rather than hiding the choice. Nothing is issued against a line
 * with no stock item: the pharmacist chooses one first.
 */
function IssueControl({
  line,
  drugs,
  encounterId,
  disabled,
  canIssue,
  canMap,
}: {
  line: DispenseLine;
  drugs: Drug[];
  encounterId: number;
  disabled: boolean;
  /** The signed-in role may issue (dispenseLine) and choose stock items (mapPrescriptionDrug). */
  canIssue: boolean;
  canMap: boolean;
}) {
  if (line.outstanding === 0) {
    return (
      <span className="flex items-center gap-1.5 text-[11.5px] text-ink-3">
        <CheckCircle2 size={13} strokeWidth={2} className="shrink-0 text-ok" />
        Fully issued
        {line.issues[0]?.batchNo && <span className="tnum">· batch {line.issues[0].batchNo}</span>}
      </span>
    );
  }

  if (disabled) {
    return <span className="text-[11.5px] text-ink-3">Bill closed, not issuable</span>;
  }

  if (line.source === "unmapped" || !line.drug) {
    if (!canMap) return <span className="text-[11.5px] text-ink-3">The pharmacy chooses the stock item</span>;
    return <StockItemForm line={line} drugs={drugs} encounterId={encounterId} change={false} />;
  }

  if (line.masterChanged) {
    return <span className="text-[11.5px] text-ink-3">Not issuable as prescribed</span>;
  }

  // A pharmacist's choice can be changed while nothing has gone out against it.
  const changeChoice =
    canMap && line.source === "mapped" && line.dispensed === 0 ? (
      <details className="mt-1.5">
        <summary className="cursor-pointer text-[11.5px] text-ink-3 hover:text-accent">Change stock item</summary>
        <div className="mt-1.5">
          <StockItemForm line={line} drugs={drugs} encounterId={encounterId} change />
        </div>
      </details>
    ) : null;

  if (!line.suggested) {
    const expiredOnly = (line.stock?.expiredQty ?? 0) > 0;
    return (
      <div>
        <span className="flex items-center gap-2">
          <Badge tone="critical" dot>
            <PackageX size={11} strokeWidth={2.5} />
            {expiredOnly ? "Only expired stock" : "Out of stock"}
          </Badge>
          <Link
            href="/pharmacy/stock"
            className="text-[11.5px] text-ink-3 hover:text-accent hover:underline"
          >
            Receive a batch →
          </Link>
        </span>
        {changeChoice}
      </div>
    );
  }

  if (!canIssue) return <span className="text-[11.5px] text-ink-3">Awaiting issue at the pharmacy counter</span>;

  const unit = unitNoun(line.drug.form);

  return (
    <div>
      <p className="mb-1 text-[11px] leading-tight text-ink-3">
        Batches of <span className="font-medium text-ink-2">{drugLabel(line.drug)}</span>
      </p>
      <form action={dispenseLine} className="flex items-center gap-1.5">
        <NoImplicitSubmit />
        <SubmissionToken />
        <input type="hidden" name="encounterId" value={encounterId} />
        <input type="hidden" name="prescriptionId" value={line.rx.id} />
        <Select
          name="batchId"
          defaultValue={line.suggested.batch.id}
          required
          aria-label={`Batch for ${line.rx.drugName}`}
          className="min-w-0 flex-1 text-[12px]"
        >
          {line.batches.map((b) => (
            <option key={b.id} value={b.id}>
              {batchOptionLabel(b, unit)}
            </option>
          ))}
        </Select>
        <Input
          name="qty"
          type="number"
          min={1}
          step={1}
          required
          // A line written without a drug-master item states no unit, so how
          // many of the chosen item to issue is the pharmacist's to enter.
          defaultValue={line.source === "prescribed" ? line.suggested.qty : undefined}
          aria-label={`Quantity of ${line.rx.drugName}`}
          className="tnum w-[58px] shrink-0 px-1.5 text-right"
        />
        <SubmitButton size="sm" className="shrink-0">
          Issue
        </SubmitButton>
      </form>
      {changeChoice}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Refusals
 * ──────────────────────────────────────────────────────────────────────────── */

/** The counter's refusal, said as a sentence about the shelf. */
function Refusal({
  code,
  lines,
  rxId,
  batchId,
  qty,
}: {
  code: RefusalCode;
  lines: DispenseLine[];
  rxId: number;
  batchId: number;
  qty: number;
}) {
  const line = lines.find((l) => l.rx.id === rxId);
  const batch = line?.stock?.batches.find((b) => b.id === batchId);
  const drugName = line?.rx.drugName ?? "That drug";
  const unit = line?.drug ? unitNoun(line.drug.form) : "units";

  if (code === "expired" && batch) {
    return (
      <RefusalNotice title={`Batch ${batch.batchNo} expired on ${fmtDate(batch.expiryAt)}`}>
        Nothing was issued and nothing was charged. Expired stock stays on the system so it can be
        accounted for and destroyed, never issued. Pick an in-date batch of {drugName} from the
        list on that line.
      </RefusalNotice>
    );
  }

  if (code === "stock" && batch) {
    return (
      <RefusalNotice title={`Batch ${batch.batchNo} holds only ${batch.qtyOnHand} ${unit}`}>
        {qty} were asked for, so nothing was issued. A batch never issues more than it holds. Take
        the {batch.qtyOnHand} this batch has and the rest stays outstanding for the next batch, or
        pick a batch with more in it.
      </RefusalNotice>
    );
  }

  if (code === "gone") {
    return (
      <RefusalNotice title="That batch was drawn down while this screen was open">
        Another counter issued from it first, so nothing was issued here and nothing was charged.
        The quantities below are current. Issue again against the batch now suggested.
      </RefusalNotice>
    );
  }

  return (
    <RefusalNotice title={`Nothing issuable of ${drugName}`}>
      No in-date batch has any stock left. Receive a batch into the store, then issue this line.
    </RefusalNotice>
  );
}
