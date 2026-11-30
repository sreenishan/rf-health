import { aiOffered } from "@/lib/ai/server";
import { AiInteractionExplainer } from "@/components/ai-assist";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, PackageX } from "lucide-react";
import { getBillingContext, STATUS_BILLED } from "@/lib/billing";
import { dispenseLine, mapPrescriptionDrug } from "@/app/actions/pharmacy";
import { DRUG_FORMS } from "@/lib/constants";
import type { Drug } from "@/lib/db";
import { inr } from "@/lib/money";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import { Badge, StatusBadge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardLink } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { StatValue } from "@/components/ui/stat";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, STACK_660_FOOT, stackCell } from "@/components/ui/stacked-table";
import { DateTimeUnits, HeldName, RefUnits } from "@/components/nowrap-units";
import { BackLink } from "@/components/back-link";
import { PatientHeader } from "@/components/patient-header";
import {
  drugLabel,
  getEncounterDispensing,
  unitNoun,
  type DispenseLine,
  type RefusalCode,
} from "../_lib/data";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { batchOptionLabel, DASH, RefusalNotice } from "../_lib/ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { parseId } from "@/lib/ids";
import { ALLERGY_WARNING, OVERRIDE_REASON_MAX, allergyAck, matchAllergies, type AllergyMatch, type AllergySource } from "@/lib/allergy-match";
import { allergySourceOf } from "@/lib/patient-allergies";
import { allergyOverridesOf } from "@/lib/allergy-overrides";
import { AllergyMatchList, AllergyWarningBox, RxLineAllergy } from "@/components/rx-allergy";
import { Textarea } from "@/components/ui/field";

export const dynamic = "force-dynamic";

/**
 * The prescription (with its 300px Issue column) needs about 570 to 600px and the issue log about 620px. They are
 * tables from 660px of card (STACK_660: a 768 tablet, every laptop, the 1024 window with the labelled rail kept
 * open) and stacked records on a phone, so the batch, the quantity, Issue and the totals never go behind a
 * sideways scroll. The rail sits beside them from
 * 1400px (about 760px left for them at 1440); at 1280 it follows them, as at 1024, rather than leave them
 * about 600px.
 */
const S = STACK_660;
const FOOT = STACK_660_FOOT;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** The prescription's cells sit on 12px of padding, from the top, in the table; a stacked record sets its own. */
const TOP = "@min-[660px]:py-[12px] @min-[660px]:align-top";
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[660px]:text-right";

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
 *
 * Presentation (Wave 5): no page breadcrumb (the header's breadcrumb is the
 * one, and Back to Dispensing, BackLink, is the way back); string-titled panels with their basis
 * as the note; the counter's headline figure is the shared StatValue and its
 * rails the shared RailList; the issue controls are 30px row tools. Test hooks
 * kept: the Prescription and Issued panels by their headings, each line's row
 * with the written drug name as the first cell's first div and the columns in
 * their order (Drug, Rx, Issued, Due, Issue), and every form, name and label.
 */
export default async function DispensePage({
  params,
  searchParams,
}: {
  params: Promise<{ encounterId: string }>;
  searchParams: Promise<{ refused?: string; rx?: string; batch?: string; qty?: string; allergyRx?: string; allergyItem?: string }>;
}) {
  const user = await requirePageAccess();
  const { encounterId: raw } = await params;
  const { refused, rx: refusedRx, batch: refusedBatch, qty: refusedQty, allergyRx, allergyItem } = await searchParams;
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
  // AI explainer of the allergy warnings the rules found (drafts only; read, never saved).
  const aiExplain = sheet.lines.length > 0 && (await aiOffered(user.role, "interactions"));

  // Allergies (OD-5, OD-5c): each line's matches now, the reasons given to
  // override them, and the warning a refused mapping brought back (ids only).
  const allergies = await allergySourceOf(patient.id);
  const overrides = await allergyOverridesOf(sheet.lines.map((l) => l.rx.id));
  const warnRx = parseId(allergyRx ?? "");
  const warnItem = parseId(allergyItem ?? "");
  const pending = maps && warnRx && warnItem ? { rxId: warnRx, item: sheet.drugs.find((d) => d.id === warnItem) ?? null } : null;

  // Drugs on this prescription the store is short of or is about to lose to
  // expiry — the only stock facts that belong on a dispensing screen.
  const notes = sheet.lines
    .filter((l) => l.stock && (l.stock.belowReorder || l.stock.expiringQty > 0 || l.stock.expiredQty > 0))
    .filter((l, i, all) => all.findIndex((o) => o.stock?.drug.id === l.stock?.drug.id) === i);

  const outstanding = !done && !isBilled;
  const lineCount = `${sheet.lines.length} line${sheet.lines.length === 1 ? "" : "s"}`;

  return (
    <>
      <PageHeader
        title="Dispense Medicines"
        subtitle={
          <>
            {/* Short facts as units, a no-break space before each dot: a line never ends on "Dr." or "Encounter"
                and never starts with a dot. */}
            {enc.type.toUpperCase()}
            {"\u00a0"}· {enc.department}
            {"\u00a0"}· <HeldName name={consultant.name} />
            {"\u00a0"}· <span className="whitespace-nowrap">Encounter #{enc.id}</span>
          </>
        }
        actions={
          <>
            {/* Where the page breadcrumb used to be: the way back to the worklist. */}
            <BackLink href="/pharmacy">Back to Dispensing</BackLink>
            {/* Only to a role that may open the billing screen (GAP-201): not the pharmacy. */}
            {canAccess(user.role, `/billing/${encounterId}`) && (
              <Link href={`/billing/${encounterId}`} className={buttonVariants({ variant: "secondary" })}>
                Open Bill
              </Link>
            )}
          </>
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

      {/* The rail beside the work from 1400px; at 1280 it follows the work, so the prescription keeps a table's
          width (beside a 320px rail it had about 600px). */}
      <div className="grid grid-cols-1 items-start gap-stack min-[1400px]:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ── Work surface ─────────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-stack">
          {isBilled && (
            <Card as="div" className="flex items-start gap-[12px] px-gutter-sm py-[14px] sm:px-gutter">
              <CheckCircle2 size={16} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0 text-ok" />
              <p className="text-body-sm text-ink-2">
                This encounter has been billed. Medicines are not issued against a closed bill; the
                lines below are the record of what was prescribed and what went out.
              </p>
            </Card>
          )}

          <Panel
            className={outstanding ? "border-warn-border" : undefined}
            title="Prescription"
            note={
              done
                ? `all ${lineCount} fully issued`
                : `${sheet.linesOutstanding} of ${lineCount} still to issue`
            }
            actions={
              !done ? (
                <span className="tnum text-body-sm font-semibold text-warn">
                  {sheet.qtyOutstanding} units due
                </span>
              ) : (
                <StatusPill tone="ok">Complete</StatusPill>
              )
            }
            bodyClassName="p-0"
          >
            <div className="@container">
              <Table role="table" aria-label="Prescription lines" className={S.table}>
                <THead role="rowgroup" className={cn(S.head, outstanding && "bg-warn-soft [&_th]:border-warn-border")}>
                  <tr role="row">
                    <TH role="columnheader" className="min-w-[180px] whitespace-normal">
                      Drug · dose, frequency, duration
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%]">
                      Rx
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%]">
                      Issued
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%]">
                      Due
                    </TH>
                    <TH role="columnheader" className="w-[300px]">
                      {issues ? "Issue from batch" : "Issue"}
                    </TH>
                  </tr>
                </THead>
                <TBody role="rowgroup" className={S.body}>
                  {sheet.lines.map((line) => (
                    <TR key={line.rx.id} role="row" className={S.row}>
                      <td role="cell" className={cell(TOP, { full: true })}>
                        <div className="font-medium leading-[20px] text-ink">{line.rx.drugName}</div>
                        <div className="mt-[2px] text-caption text-ink-3">
                          {line.rx.dose} · {line.rx.frequency} · {line.rx.duration}
                        </div>
                        <LineIdentity line={line} />
                        <RxLineAllergy matches={lineMatches(line, allergies)} overrides={overrides.get(line.rx.id) ?? []} />
                      </td>
                      <td role="cell" data-label="Rx" className={cell(cn(TOP, NUM, "text-ink-2"), { label: true })}>
                        {line.rx.quantity}
                        {line.source === "prescribed" && line.drug ? (
                          <span className="block text-caption font-normal text-ink-3">
                            {unitNoun(line.drug.form, line.rx.quantity)}
                          </span>
                        ) : (
                          // Written without a drug-master item, so in no stated
                          // unit: a stock item chosen later does not supply one.
                          <span className="block text-caption font-normal text-ink-3">
                            unit not stated by prescriber
                          </span>
                        )}
                      </td>
                      <td
                        role="cell"
                        data-label="Issued"
                        className={cell(cn(TOP, NUM, line.dispensed > 0 && "font-medium text-ok"), { label: true })}
                      >
                        {line.dispensed > 0 ? line.dispensed : DASH}
                      </td>
                      <td
                        role="cell"
                        data-label="Due"
                        className={cell(cn(TOP, NUM, line.outstanding > 0 && "font-semibold text-warn"), { label: true })}
                      >
                        {line.outstanding > 0 ? line.outstanding : DASH}
                      </td>
                      <td role="cell" className={cell("@min-[660px]:py-[10px] @min-[660px]:align-top", { full: true })}>
                        <IssueControl
                          line={line}
                          drugs={sheet.drugs}
                          encounterId={encounterId}
                          disabled={isBilled}
                          canIssue={issues}
                          canMap={maps}
                          warning={
                            pending && pending.rxId === line.rx.id && pending.item && !isBilled
                              ? { item: pending.item, allergies }
                              : null
                          }
                        />
                      </td>
                    </TR>
                  ))}
                </TBody>
                <tfoot className={FOOT.foot}>
                  <tr className={FOOT.row}>
                    <td className={cn(FOOT.cell, FOOT.title)}>Total units</td>
                    <td data-label="Rx" className={cn(FOOT.cell, FOOT.figure, "font-semibold")}>
                      {sheet.qtyPrescribed}
                    </td>
                    <td data-label="Issued" className={cn(FOOT.cell, FOOT.figure, "font-semibold text-ok")}>
                      {sheet.qtyDispensed}
                    </td>
                    <td data-label="Due" className={cn(FOOT.cell, FOOT.figure, "font-semibold text-warn")}>
                      {sheet.qtyOutstanding}
                    </td>
                    <td className={cn(FOOT.cell, "hidden @min-[660px]:table-cell")} />
                  </tr>
                </tfoot>
              </Table>
            </div>
          </Panel>

          {/* ── What has gone out ──────────────────────────────────────────── */}
          <Panel
            title="Issued"
            note={
              sheet.issues.length
                ? "each issue decremented its batch and posted a Pharmacy line to the bill"
                : "nothing issued yet"
            }
            actions={
              sheet.issues.length ? (
                <span className="text-label text-ink-3">
                  Charged{" "}
                  <span className="tnum text-body-sm font-semibold text-ink">{inr(sheet.issuedValue)}</span>
                </span>
              ) : null
            }
            bodyClassName="p-0"
          >
            {sheet.issues.length === 0 ? (
              <p className="px-gutter-sm py-[14px] text-body-sm text-ink-3 sm:px-gutter">
                {issues
                  ? "Choose a batch on a line above and issue against it. The batch quantity falls by exactly what goes out, the issue is recorded here, and a Pharmacy line at the drug's unit rate lands on this patient's bill."
                  : "Nothing issued yet. The pharmacy issues each line from a batch, and every issue is listed here."}
              </p>
            ) : (
              <div className="@container">
                <Table role="table" aria-label="Medicines issued on this encounter" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <tr role="row">
                      <TH role="columnheader" className="w-[1%]">
                        Issued
                      </TH>
                      <TH role="columnheader" className="min-w-[140px]">
                        Drug
                      </TH>
                      <TH role="columnheader" className="w-[1%]">
                        Batch
                      </TH>
                      <TH role="columnheader" numeric className="w-[1%]">
                        Qty
                      </TH>
                      <TH role="columnheader" numeric className="w-[1%]">
                        Rate
                      </TH>
                      <TH role="columnheader" numeric className="w-[1%]">
                        Amount
                      </TH>
                    </tr>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {sheet.issues.map((i) => (
                      <TR key={i.id} role="row" className={S.row}>
                        <td
                          role="cell"
                          data-label="Issued"
                          className={cell("text-label tnum text-ink-2", { label: true })}
                        >
                          <DateTimeUnits at={i.dispensedAt} />
                        </td>
                        {/* The drug leads a stacked record (order applies to the grid only). */}
                        <td role="cell" className={cell("order-first text-body-sm @min-[660px]:order-none", { full: true })}>
                          {i.drugName}
                        </td>
                        <td
                          role="cell"
                          data-label="Batch"
                          className={cell("font-mono text-label tnum text-ink-2", { label: true })}
                        >
                          {/* The batch, then its expiry as one unit: a narrow column breaks between the two. */}
                          <span className="whitespace-nowrap">{i.batchNo ?? "–"}</span>
                          {i.expiryAt && <span className="whitespace-nowrap text-ink-3"> · exp {fmtDate(i.expiryAt)}</span>}
                        </td>
                        <td role="cell" data-label="Qty" className={cell(cn(NUM, "font-medium"), { label: true })}>
                          {i.qty}
                        </td>
                        <td role="cell" data-label="Rate" className={cell(cn(NUM, "whitespace-nowrap text-label text-ink-2"), { label: true })}>
                          {inr(i.rate)}
                        </td>
                        <td role="cell" data-label="Amount" className={cell(cn(NUM, "whitespace-nowrap font-semibold"), { label: true })}>
                          {inr(i.amount)}
                        </td>
                      </TR>
                    ))}
                  </TBody>
                  <tfoot className={FOOT.foot}>
                    <tr className={FOOT.row}>
                      <td colSpan={5} className={cn(FOOT.cell, FOOT.title)}>
                        Charged to this bill as Pharmacy
                      </td>
                      <td className={cn(FOOT.cell, "tnum tabular-nums whitespace-nowrap text-card-title font-semibold @min-[660px]:text-right")}>
                        {inr(sheet.issuedValue)}
                      </td>
                    </tr>
                  </tfoot>
                </Table>
              </div>
            )}
          </Panel>
        </div>

        {/* ── The instrument ───────────────────────────────────────────────── */}
        <aside className="min-w-0 space-y-stack">
          <Panel
            title="Counter"
            actions={
              done ? (
                <StatusPill tone="ok">Nothing due</StatusPill>
              ) : (
                <StatusPill tone="warn">{sheet.linesOutstanding} to issue</StatusPill>
              )
            }
            bodyClassName="px-gutter-sm pb-[14px] pt-[16px] sm:px-gutter"
          >
            <StatValue
              label="Units still to issue"
              value={sheet.qtyOutstanding}
              tone={sheet.qtyOutstanding > 0 ? "warn" : "ok"}
              note={`of ${sheet.qtyPrescribed} prescribed across ${lineCount}`}
            />
            <RailList className="mt-[14px] border-t border-line">
              <RailRow label="Units issued" value={sheet.qtyDispensed} />
              <RailRow
                label="Lines outstanding"
                value={`${sheet.linesOutstanding} of ${sheet.lines.length}`}
                tone={sheet.linesOutstanding > 0 ? "warn" : "default"}
              />
              <RailRow label="Issues recorded" value={sheet.issues.length} />
            </RailList>
          </Panel>

          {aiExplain && <AiInteractionExplainer encounterId={encounterId} />}

          {/* ── Where the money goes ───────────────────────────────────────── */}
          <Panel title="Charge & Payer" bodyClassName="px-gutter-sm py-[4px] sm:px-gutter">
            <RailList>
              <RailRow label="Pharmacy charged" value={inr(sheet.issuedValue)} />
              <RailRow label="Payer" value={payer.name} />
              <RailRow
                label="Patient co-pay"
                value={`${payer.copayPercent}%`}
                tone={payer.copayPercent >= 100 ? "default" : "warn"}
              />
              <RailRow label="Policy no." breakAnywhere value={ctx.policyNo ? <RefUnits value={ctx.policyNo} /> : "–"} />
            </RailList>
            <p className="border-t border-line py-[10px] text-caption text-ink-3">
              Issuing posts a Pharmacy line to this encounter&apos;s bill at the drug&apos;s unit
              rate, split between {payer.name} and the patient on the same co-pay terms as every
              other line.
            </p>
          </Panel>

          {/* ── Stock facts about these drugs ──────────────────────────────── */}
          {notes.length > 0 && (
            <Panel title="Stock Notes" bodyClassName="px-gutter-sm py-[4px] sm:px-gutter">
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
              <div className="border-t border-line py-[6px]">
                <CardLink href="/pharmacy/stock" className="-ml-[8px]">
                  Open stock on hand
                </CardLink>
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

/** The quiet caption line of the issue column and the identity notes. */
const NOTE = "text-caption text-ink-3";

/** A 30px row tool, 40px on touch, on the label type (a select or a field inside a table cell). */
const ROW_TOOL = "h-[30px] text-label pointer-coarse:h-[40px]";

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
        <div className={cn("mt-[6px] space-y-[4px]", NOTE)}>
          <StatusPill tone="critical">Drug-master item changed since prescribing</StatusPill>
          <p>
            Its item now reads <span className="font-medium text-ink-2">{line.masterChanged}</span>. Nothing is
            issued against this line; ask the prescriber to prescribe it again from the drug list.
          </p>
        </div>
      );
    }
    return (
      <div className={cn("mt-[6px]", NOTE)}>
        Prescribed from the drug master: <span className="font-medium text-ink-2">{drugLabel(line.drug)}</span>
        {rate}
      </div>
    );
  }

  if (line.source === "mapped" && line.drug) {
    return (
      <div className={cn("mt-[6px]", NOTE)}>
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
        <div className={cn("mt-[6px]", NOTE)}>
          Issued as <span className="font-medium text-ink-2">{line.issues[0].drugName}</span>, before stock items
          were recorded on prescriptions.
        </div>
      )}
      {line.outstanding > 0 && (
        <div className="mt-[6px]">
          <StatusPill tone="warn">No stock item chosen</StatusPill>
        </div>
      )}
    </>
  );
}

/**
 * A line's allergy matches as the counter sees it: by what was written and by
 * the stock item it is issued from (OD-5, OD-5c). Evaluated when the screen is
 * drawn, so an allergy recorded after prescribing shows too. Read-only.
 */
function lineMatches(line: DispenseLine, allergies: AllergySource): AllergyMatch[] {
  const drugName = line.drug && line.source === "mapped" ? `${line.rx.drugName} ${drugLabel(line.drug)}` : line.rx.drugName;
  return matchAllergies({ drugId: line.drug?.id ?? null, drugName }, allergies);
}

/**
 * A mapping refused for an allergy (OD-5c): the warning for the item the
 * pharmacist chose, and the same choice again with the pharmacist's reason,
 * bound to exactly these matches. "Choose another item" goes back to the line.
 */
function AllergyMapForm({
  line,
  item,
  matches,
  encounterId,
}: {
  line: DispenseLine;
  item: Drug;
  matches: AllergyMatch[];
  encounterId: number;
}) {
  const change = line.source === "mapped";
  return (
    <form action={mapPrescriptionDrug} className="space-y-[8px]" data-allergy-map-form>
      <input type="hidden" name="encounterId" value={encounterId} />
      <input type="hidden" name="prescriptionId" value={line.rx.id} />
      <input type="hidden" name="drugId" value={item.id} />
      <input type="hidden" name="allergyAck" value={allergyAck({ drugId: item.id, drugName: drugLabel(item) }, matches)} />
      <AllergyWarningBox title={ALLERGY_WARNING.title}>
        <p className="text-caption text-ink-2">
          Stock item chosen: <span className="font-medium text-ink">{drugLabel(item)}</span>
        </p>
        <AllergyMatchList matches={matches} />
      </AllergyWarningBox>
      {change && (
        <div>
          <Label htmlFor={`stock-item-reason-${line.rx.id}`}>Reason for the change</Label>
          <Input
            id={`stock-item-reason-${line.rx.id}`}
            name="reason"
            required
            maxLength={200}
            autoComplete="off"
            className={ROW_TOOL}
          />
        </div>
      )}
      <div>
        <Label htmlFor={`allergy-reason-${line.rx.id}`}>{ALLERGY_WARNING.pharmacistReasonLabel}</Label>
        <Textarea
          id={`allergy-reason-${line.rx.id}`}
          name="allergyReason"
          rows={2}
          required
          maxLength={OVERRIDE_REASON_MAX}
          autoComplete="off"
        />
        <p className={cn("mt-[4px]", NOTE)}>Required. Saved in the audit trail and shown to the doctor.</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-[8px]">
        <Link href={`/pharmacy/${encounterId}`} className="text-label font-medium text-accent hover:underline">
          Choose another item
        </Link>
        <SubmitButton size="sm" variant="secondary" className="shrink-0">
          Use this item despite the allergy
        </SubmitButton>
      </div>
    </form>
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
    <form action={mapPrescriptionDrug} className="space-y-[8px]">
      <input type="hidden" name="encounterId" value={encounterId} />
      <input type="hidden" name="prescriptionId" value={line.rx.id} />
      <Select
        name="drugId"
        defaultValue=""
        required
        aria-label={`Stock item for ${line.rx.drugName}`}
        className={ROW_TOOL}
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
            className={ROW_TOOL}
          />
        </div>
      )}
      <div className="flex items-start justify-between gap-[8px]">
        <p className={cn("min-w-0", NOTE)}>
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
  warning = null,
}: {
  line: DispenseLine;
  drugs: Drug[];
  encounterId: number;
  disabled: boolean;
  /** The signed-in role may issue (dispenseLine) and choose stock items (mapPrescriptionDrug). */
  canIssue: boolean;
  canMap: boolean;
  /** A mapping of this line refused for an allergy: the item chosen, to warn about. */
  warning?: { item: Drug; allergies: AllergySource } | null;
}) {
  if (line.outstanding === 0) {
    return (
      <span className={cn("flex items-center gap-[6px]", NOTE)}>
        <CheckCircle2 size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ok" />
        Fully issued
        {line.issues[0]?.batchNo && <span className="tnum">· batch {line.issues[0].batchNo}</span>}
      </span>
    );
  }

  if (disabled) {
    return <span className={NOTE}>Bill closed, not issuable</span>;
  }

  if (warning && canMap && line.rx.drugId == null && line.dispensed === 0) {
    const matches = matchAllergies({ drugId: warning.item.id, drugName: drugLabel(warning.item) }, warning.allergies);
    if (matches.length > 0) {
      return <AllergyMapForm line={line} item={warning.item} matches={matches} encounterId={encounterId} />;
    }
  }

  if (line.source === "unmapped" || !line.drug) {
    if (!canMap) return <span className={NOTE}>The pharmacy chooses the stock item</span>;
    return <StockItemForm line={line} drugs={drugs} encounterId={encounterId} change={false} />;
  }

  if (line.masterChanged) {
    return <span className={NOTE}>Not issuable as prescribed</span>;
  }

  // A pharmacist's choice can be changed while nothing has gone out against it.
  const changeChoice =
    canMap && line.source === "mapped" && line.dispensed === 0 ? (
      <details className="mt-[8px]">
        <summary className="w-fit cursor-pointer rounded-chip text-caption text-ink-3 hover:text-accent">
          Change stock item
        </summary>
        <div className="mt-[8px]">
          <StockItemForm line={line} drugs={drugs} encounterId={encounterId} change />
        </div>
      </details>
    ) : null;

  if (!line.suggested) {
    const expiredOnly = (line.stock?.expiredQty ?? 0) > 0;
    return (
      <div>
        <span className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px]">
          <Badge tone="critical" dot>
            <PackageX size={11} strokeWidth={2.5} />
            {expiredOnly ? "Only expired stock" : "Out of stock"}
          </Badge>
          <Link
            href="/pharmacy/stock"
            className="text-caption text-ink-3 underline-offset-2 hover:text-accent hover:underline"
          >
            Receive a batch →
          </Link>
        </span>
        {changeChoice}
      </div>
    );
  }

  if (!canIssue) return <span className={NOTE}>Awaiting issue at the pharmacy counter</span>;

  const unit = unitNoun(line.drug.form);

  return (
    <div>
      <p className={cn("mb-[6px]", NOTE)}>
        Batches of <span className="font-medium text-ink-2">{drugLabel(line.drug)}</span>
      </p>
      <form action={dispenseLine} className="flex items-center gap-[6px]">
        <NoImplicitSubmit />
        <SubmissionToken />
        <input type="hidden" name="encounterId" value={encounterId} />
        <input type="hidden" name="prescriptionId" value={line.rx.id} />
        <Select
          name="batchId"
          defaultValue={line.suggested.batch.id}
          required
          aria-label={`Batch for ${line.rx.drugName}`}
          className={cn("min-w-0 flex-1", ROW_TOOL)}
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
          className={cn("tnum w-[58px] shrink-0 px-[6px] text-right", ROW_TOOL)}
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
