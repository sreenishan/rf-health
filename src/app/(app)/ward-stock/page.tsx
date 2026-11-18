import Link from "next/link";
import { Boxes, PackageX, PackageCheck, Layers } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { giveFromWardStock, raiseTopUpIndent, saveWardStockItem } from "@/app/actions/medicine-requests";
import { wardPatients, wardStockList, wardStockUses, wardsBelowMinimum } from "@/lib/medicine-request-data";
import { MAX_QTY, belowMinimum, topUpQty } from "@/lib/medicine-request";
import { listDrugs, listWards } from "@/app/(app)/pharmacy/_lib/data";
import { drugLabel, unitNoun } from "@/lib/drug-identity";
import { parseId } from "@/lib/ids";
import { inr } from "@/lib/money";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { canAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

const NOTE = "text-caption text-ink-3";

/**
 * Ward Stock (hospital feedback step 4, owner decisions of 18 Nov 2026): the
 * set stock each ward keeps of common items, its level against the minimum
 * (below it is flagged), and three things done here:
 *  - Give from Ward Stock (a nurse or a doctor): a dose for a patient in a
 *    bed of this ward; the ward's stock falls and the dose is charged to the
 *    patient at the drug's unit rate, as a pharmacy issue is (decision 1);
 *  - Raise Top-up (a nurse, or Pharmacy): an ordinary ward indent for the
 *    store, which adds to this stock when Pharmacy issues it on Ward Indents;
 *  - the stock list itself, set by Pharmacy and the administrator (an item
 *    added with the count the ward holds, and each item's minimum; decision 3).
 * Under it, the doses given from this ward's stock.
 */
export default async function WardStockPage({ searchParams }: { searchParams: Promise<{ ward?: string }> }) {
  const user = await requirePageAccess();
  await ensureSeeded();
  const wards = await listWards();
  const asked = parseId((await searchParams).ward ?? "");
  const current = wards.find((w) => w.id === asked) ?? wards[0];

  if (!current) {
    return (
      <>
        <PageHeader title="Ward Stock" />
        <EmptyState icon={<Layers strokeWidth={1.75} />} title="No ward is set up" message="Add a ward in Masters first." />
      </>
    );
  }

  const [stock, patients, uses, below, drugs] = await Promise.all([
    wardStockList(current.id),
    wardPatients(current.id),
    wardStockUses(current.id),
    wardsBelowMinimum(),
    listDrugs(),
  ]);

  const gives = canAct(user.role, "giveFromWardStock");
  const tops = canAct(user.role, "raiseTopUpIndent");
  const sets = canAct(user.role, "saveWardStockItem");
  const kept = new Set(stock.map((s) => s.drug.id));
  const addable = drugs.filter((d) => !kept.has(d.id));
  const lowCount = stock.filter(belowMinimum).length;
  const giveable = stock.filter((s) => s.qtyOnHand > 0);

  const figures: FigureCardItem[] = [
    { label: "Items kept", value: stock.length, icon: Boxes },
    {
      label: "Below minimum",
      value: lowCount,
      icon: PackageX,
      tone: lowCount ? "critical" : "ok",
      note: lowCount ? "raise a top-up indent" : "all at or above minimum",
    },
    {
      label: "Top-ups waiting",
      value: stock.filter((s) => s.openIndent).length,
      icon: PackageCheck,
      note: "on the store's Ward Indents",
    },
  ];

  return (
    <>
      <PageHeader
        title="Ward Stock"
        subtitle={`${current.name} · the items this ward keeps, against their minimum levels`}
        actions={
          canAccess(user.role, "/pharmacy/indents") ? (
            <Link href="/pharmacy/indents" className={buttonVariants({ variant: "secondary", size: "md" })}>
              <PackageCheck size={14} aria-hidden />
              Ward Indents
            </Link>
          ) : undefined
        }
      />

      <SegmentedNav
        label="Ward"
        className="mb-[16px]"
        items={wards.map((w) => ({
          href: `/ward-stock?ward=${w.id}`,
          label: below.get(w.id) ? `${w.name} (${below.get(w.id)} low)` : w.name,
          current: w.id === current.id,
        }))}
      />

      <FigureCard label="Ward stock summary" figures={figures} size="md" />

      <div className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-stack">
          <Panel
            className={cn("min-w-0", lowCount ? "border-critical-border" : undefined)}
            title="Stock on the Ward"
            note={stock.length ? "below minimum is flagged; a top-up is an indent to the store" : "no items set up"}
            bodyClassName="p-0"
          >
            {stock.length === 0 ? (
              <EmptyState
                variant="line"
                title={
                  sets
                    ? "This ward keeps no items yet. Add the items it keeps, with the count on the ward and the minimum."
                    : "This ward keeps no items yet. Pharmacy sets up each ward's stock list."
                }
              />
            ) : (
              <Table aria-label={`${current.name} ward stock`}>
                <THead>
                  <tr>
                    <TH>Item</TH>
                    <TH numeric>On Ward</TH>
                    <TH numeric>Minimum</TH>
                    <TH>Level</TH>
                    <TH>Top-up</TH>
                    {sets && <TH>Set Minimum</TH>}
                  </tr>
                </THead>
                <TBody>
                  {stock.map((s) => {
                    const low = belowMinimum(s);
                    return (
                      <TR key={s.id} data-ward-stock-id={s.id} className={cn("align-top", low && "bg-critical-soft/40")}>
                        <TD className="align-top">
                          <span className="block font-medium text-ink">{drugLabel(s.drug)}</span>
                          <span className={cn("block", NOTE)}>
                            {s.drug.form} · {inr(s.drug.unitRate)} / {unitNoun(s.drug.form, 1)}
                          </span>
                        </TD>
                        <TD numeric className={cn("align-top font-semibold", low && "text-critical")}>
                          {s.qtyOnHand}
                        </TD>
                        <TD numeric className="align-top text-ink-2">
                          {s.minLevel}
                        </TD>
                        <TD className="align-top">
                          {low ? <StatusPill tone="critical">Below minimum</StatusPill> : <StatusPill tone="ok">OK</StatusPill>}
                        </TD>
                        <TD className="align-top">
                          {s.openIndent ? (
                            <span className={NOTE}>
                              <span className="block font-medium text-ink-2">
                                {s.openIndent.qtyRequested} requested
                              </span>
                              {fmtDate(s.openIndent.requestedAt)} · waiting on the store
                            </span>
                          ) : tops ? (
                            <form action={raiseTopUpIndent} className="flex items-center gap-[6px]">
                              <NoImplicitSubmit />
                              <SubmissionToken />
                              <input type="hidden" name="wardId" value={current.id} />
                              <input type="hidden" name="drugId" value={s.drug.id} />
                              <Input
                                name="qty"
                                type="number"
                                min={1}
                                max={MAX_QTY}
                                step={1}
                                required
                                defaultValue={topUpQty(s)}
                                aria-label={`Top-up quantity of ${drugLabel(s.drug)}`}
                                className="tnum h-[30px] w-[70px] px-[6px] text-right text-label pointer-coarse:h-[40px]"
                              />
                              <SubmitButton size="sm" variant={low ? "primary" : "secondary"}>
                                Raise Top-up
                              </SubmitButton>
                            </form>
                          ) : (
                            <span className={NOTE}>None waiting</span>
                          )}
                        </TD>
                        {sets && (
                          <TD className="align-top">
                            <form action={saveWardStockItem} className="flex items-center gap-[6px]">
                              <NoImplicitSubmit />
                              <SubmissionToken />
                              <input type="hidden" name="wardId" value={current.id} />
                              <input type="hidden" name="drugId" value={s.drug.id} />
                              <Input
                                name="minLevel"
                                type="number"
                                min={0}
                                max={MAX_QTY}
                                step={1}
                                required
                                defaultValue={s.minLevel}
                                aria-label={`Minimum level of ${drugLabel(s.drug)}`}
                                className="tnum h-[30px] w-[70px] px-[6px] text-right text-label pointer-coarse:h-[40px]"
                              />
                              <SubmitButton size="sm" variant="secondary">
                                Save
                              </SubmitButton>
                            </form>
                          </TD>
                        )}
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            )}
          </Panel>

          <Panel
            className="min-w-0"
            title="Given from Ward Stock"
            note={uses.length ? "newest first; each dose charged to the patient" : "nothing given yet"}
            bodyClassName="p-0"
          >
            {uses.length === 0 ? (
              <EmptyState variant="line" title="No dose has been given from this ward's stock yet." />
            ) : (
              <Table aria-label={`Given from ${current.name} ward stock`}>
                <THead>
                  <tr>
                    <TH>Given</TH>
                    <TH>Patient</TH>
                    <TH>Item</TH>
                    <TH numeric>Qty</TH>
                    <TH numeric>Charged</TH>
                  </tr>
                </THead>
                <TBody>
                  {uses.map((u) => (
                    <TR key={u.id}>
                      <TD className="tnum text-label text-ink-2">
                        {fmtDateTime(u.givenAt)}
                        <span className={cn("block", NOTE)}>{u.givenByName}</span>
                      </TD>
                      <TD>
                        <Link href={`/patients/${u.patientId}`} className="font-medium text-ink hover:text-accent">
                          {u.patientName}
                        </Link>
                        <span className={cn("block tnum", NOTE)}>{u.uhid}</span>
                      </TD>
                      <TD>{drugLabel(u.drug)}</TD>
                      <TD numeric>{u.qty}</TD>
                      <TD numeric>{inr(u.amount)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        </div>

        <aside className="min-w-0 space-y-stack">
          {gives && (
            <Panel title="Give from Ward Stock" bodyClassName="px-gutter-sm pb-[18px] pt-[16px] sm:px-gutter">
              {giveable.length === 0 || patients.length === 0 ? (
                <p className="text-body-sm text-ink-3">
                  {patients.length === 0
                    ? "No patient is in a bed on this ward."
                    : "Nothing is on the ward's shelf. Raise a top-up, or a medicine request to Pharmacy."}
                </p>
              ) : (
                <form action={giveFromWardStock} id="ward-stock-give-form" className="space-y-[14px]">
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="wardId" value={current.id} />
                  <FieldGrid>
                    <Field label="Patient" required span={12}>
                      <Select name="admissionId" required defaultValue="">
                        <option value="" disabled>
                          Choose the patient…
                        </option>
                        {patients.map((p) => (
                          <option key={p.admissionId} value={p.admissionId}>
                            {p.bedNumber} · {p.patientName} ({p.uhid})
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Item" required span={12}>
                      <Select name="drugId" required defaultValue="">
                        <option value="" disabled>
                          Choose the item…
                        </option>
                        {giveable.map((s) => (
                          <option key={s.drug.id} value={s.drug.id}>
                            {drugLabel(s.drug)} · {s.qtyOnHand} on the ward
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Quantity given" required span={12}>
                      <Input name="qty" type="number" min={1} max={MAX_QTY} step={1} required className="tnum text-right" />
                    </Field>
                  </FieldGrid>
                  <SubmitButton className="w-full">Record and Charge</SubmitButton>
                  <p className="text-caption text-ink-3">
                    The ward&apos;s stock falls by the quantity and the dose is charged to the patient&apos;s bill at the
                    item&apos;s rate.
                  </p>
                </form>
              )}
            </Panel>
          )}

          {sets && (
            <Panel title="Add an Item to This Ward" bodyClassName="px-gutter-sm pb-[18px] pt-[16px] sm:px-gutter">
              {addable.length === 0 ? (
                <p className="text-body-sm text-ink-3">Every drug-master item is already on this ward&apos;s list.</p>
              ) : (
                <form action={saveWardStockItem} id="ward-stock-add-form" className="space-y-[14px]">
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="wardId" value={current.id} />
                  <FieldGrid>
                    <Field label="Item" required span={12}>
                      <Select name="drugId" required defaultValue="">
                        <option value="" disabled>
                          Choose an item…
                        </option>
                        {addable.map((d) => (
                          <option key={d.id} value={d.id}>
                            {drugLabel(d)} · {d.form}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Count on the ward now" span={6}>
                      <Input name="qtyOnHand" type="number" min={0} max={MAX_QTY} step={1} defaultValue={0} className="tnum text-right" />
                    </Field>
                    <Field label="Minimum level" required span={6}>
                      <Input name="minLevel" type="number" min={0} max={MAX_QTY} step={1} required className="tnum text-right" />
                    </Field>
                  </FieldGrid>
                  <SubmitButton className="w-full">Add to Ward Stock</SubmitButton>
                  <p className="text-caption text-ink-3">
                    After this the count changes only by a top-up issued from the store or a dose given here.
                  </p>
                </form>
              )}
            </Panel>
          )}
        </aside>
      </div>
    </>
  );
}
