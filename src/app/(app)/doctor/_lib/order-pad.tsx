import { asc, eq } from "drizzle-orm";
import { db, service, type Prescription } from "@/lib/db";
import { inr } from "@/lib/money";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { addLabOrder, addPrescription } from "@/app/actions/clinical";
import { ModalityTag, StageBadge } from "@/app/(app)/radiology/_lib/ui";
import { orderableInvestigations, type Investigation } from "./investigations";
import { DOSE_OPTIONS, DRUG_SUGGESTIONS, DURATION_OPTIONS, FREQUENCY_OPTIONS } from "./notes";
import { PadEmpty, PadList, PadRow, RaiseBlock, SigToken } from "./clinical-ui";

/**
 * The order pad the consultation screen and the inpatient chart share: what is
 * on order for the encounter, and (while the visit is open and the signed-in
 * role may order) the form that raises the next one. Each form is its own
 * sibling `<form>`, never nested in the note, so raising an order can never
 * carry an unsaved note with it.
 */

type RaisedFormat = "time" | "date" | "datetime";

const fmtRaised = (d: Date, f: RaisedFormat) =>
  f === "time" ? fmtTime(d) : f === "date" ? fmtDate(d) : fmtDateTime(d);

/* ── Investigations ──────────────────────────────────────────────────────── */

export function investigationsTotal(rows: Investigation[]): number {
  return rows.reduce((sum, r) => sum + r.rate, 0);
}

export async function InvestigationsPanel({
  encounterId,
  returnTo,
  rows,
  canOrder,
  closedNote,
  empty,
  raised = "time",
}: {
  encounterId: number;
  returnTo: string;
  rows: Investigation[];
  /** The visit takes orders and the signed-in role may raise them. */
  canOrder: boolean;
  /** Shown in place of the form when nothing more can be ordered. */
  closedNote?: string;
  empty: string;
  raised?: RaisedFormat;
}) {
  const options = canOrder ? await orderableInvestigations() : null;
  const modalities = options ? [...new Set(options.imaging.map((s) => s.modality))] : [];
  const total = investigationsTotal(rows);

  return (
    <Panel
      title="Investigations"
      actions={
        rows.length > 0 && (
          <span className="tnum text-[11px] text-ink-3">
            {rows.length} ordered · {inr(total)}
          </span>
        )
      }
      bodyClassName="p-0"
    >
      {rows.length > 0 ? (
        <PadList>
          {rows.map((r, i) => (
            <PadRow key={r.key} index={i + 1}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[12.5px] font-medium leading-snug text-ink">{r.name}</span>
                <span className="tnum shrink-0 text-[12.5px] text-ink">{inr(r.rate)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] tnum text-ink-3">
                {r.kind === "imaging" ? (
                  <>
                    <ModalityTag modality={r.modality ?? "Imaging"} />
                    {r.stage ? (
                      <StageBadge stage={r.stage} />
                    ) : (
                      <Badge tone="neutral">Not yet registered at Radiology</Badge>
                    )}
                  </>
                ) : (
                  <span className="font-medium text-ink-2">Laboratory</span>
                )}
                <span>Ordered {fmtRaised(r.orderedAt, raised)}</span>
              </div>
            </PadRow>
          ))}
        </PadList>
      ) : (
        <PadEmpty>{empty}</PadEmpty>
      )}
      {rows.some((r) => r.kind === "imaging") && (
        // The Radiology desk can register a study on a visit too, and an order
        // records no orderer, so this list does not say who ordered each one.
        <p className="border-t border-line px-3 py-2 text-[11px] leading-snug text-ink-3">
          Imaging includes any study the Radiology desk registered on this visit. Who ordered each
          study is not recorded.
        </p>
      )}

      {options ? (
        <form key={`inv-${rows.length}`} action={addLabOrder}>
          <input type="hidden" name="encounterId" value={encounterId} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <RaiseBlock title="Raise an investigation">
            <FieldGrid className="gap-y-3">
              <Field label="Investigation" span={12} required>
                <Select name="serviceId" defaultValue="" required>
                  <option value="" disabled>
                    Select a test or study…
                  </option>
                  {options.lab.length > 0 && (
                    <optgroup label="Laboratory">
                      {options.lab.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {inr(s.rate)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {modalities.map((m) => (
                    <optgroup key={m} label={`Imaging · ${m}`}>
                      {options.imaging
                        .filter((s) => s.modality === m)
                        .map((s) => (
                          <option key={s.serviceId} value={s.serviceId}>
                            {s.name} · {inr(s.rate)}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </Select>
              </Field>
              <Field
                label="Clinical history for imaging"
                span={12}
                hint="Optional. Sent to Radiology with an imaging study; laboratory tests do not carry it."
              >
                <Textarea name="clinicalHistory" rows={2} maxLength={500} autoComplete="off" />
              </Field>
              <div className="col-span-12 flex justify-end">
                <SubmitButton variant="secondary">
                  Add
                </SubmitButton>
              </div>
            </FieldGrid>
          </RaiseBlock>
        </form>
      ) : (
        closedNote && (
          <RaiseBlock title="Raise an investigation">
            <p className="text-[12px] leading-snug text-ink-3">{closedNote}</p>
          </RaiseBlock>
        )
      )}
    </Panel>
  );
}

/* ── Prescription ────────────────────────────────────────────────────────── */

/** Drug names offered while typing: the Pharmacy service master, else a short fallback list. */
async function drugSuggestions(): Promise<string[]> {
  const pharmacy = await db
    .select({ name: service.name })
    .from(service)
    .where(eq(service.category, "Pharmacy"))
    .orderBy(asc(service.name));
  return pharmacy.length ? pharmacy.map((p) => p.name) : [...DRUG_SUGGESTIONS];
}

/**
 * The prescription pad. Dose, frequency, duration and quantity start empty and
 * are required: whatever is stored is what the prescriber chose, never a
 * default they did not change.
 *
 * A prescription line records no prescriber (there is no author column), so the
 * pad lists drugs without naming who added each one.
 */
export async function PrescriptionPanel({
  title,
  encounterId,
  returnTo,
  rxs,
  canPrescribe,
  closedNote,
  empty,
}: {
  title: string;
  encounterId: number;
  returnTo: string;
  rxs: Prescription[];
  /** The visit is open and the signed-in role may prescribe. */
  canPrescribe: boolean;
  closedNote?: string;
  empty: string;
}) {
  const drugs = canPrescribe ? await drugSuggestions() : [];

  return (
    <Panel
      title={title}
      actions={
        rxs.length > 0 && (
          <span className="tnum text-[11px] text-ink-3">
            {rxs.length} drug{rxs.length === 1 ? "" : "s"}
          </span>
        )
      }
      bodyClassName="p-0"
    >
      {rxs.length > 0 ? (
        <PadList>
          {rxs.map((r, i) => (
            <PadRow key={r.id} index={i + 1}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[12.5px] font-medium leading-snug text-ink">{r.drugName}</span>
                <span className="microlabel shrink-0 tnum">Qty {r.quantity}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-2">
                <span className="tnum">{r.dose}</span>
                <SigToken>{r.frequency}</SigToken>
                <span className="text-ink-3">for {r.duration}</span>
                <span className="tnum text-[11px] text-ink-3">· Added {fmtDateTime(r.orderedAt)}</span>
              </div>
            </PadRow>
          ))}
        </PadList>
      ) : (
        <PadEmpty>{empty}</PadEmpty>
      )}

      {canPrescribe ? (
        <form key={`rx-${rxs.length}`} action={addPrescription}>
          <input type="hidden" name="encounterId" value={encounterId} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <RaiseBlock title="Prescribe a drug">
            <FieldGrid className="gap-y-3">
              <Field label="Drug" span={12} required>
                <Input
                  name="drugName"
                  list="drug-options"
                  required
                  autoComplete="off"
                  placeholder="e.g. Tab. Paracetamol 650mg"
                />
              </Field>
              <datalist id="drug-options">
                {drugs.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
              <Field label="Dose" span={4} required>
                <Select name="dose" defaultValue="" required>
                  <option value="" disabled>
                    Choose…
                  </option>
                  {DOSE_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Frequency" span={8} required>
                <Select name="frequency" defaultValue="" required>
                  <option value="" disabled>
                    Choose…
                  </option>
                  {FREQUENCY_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Duration" span={4} required>
                <Select name="duration" defaultValue="" required>
                  <option value="" disabled>
                    Choose…
                  </option>
                  {DURATION_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Quantity" span={4} required>
                <Input name="quantity" type="number" inputMode="numeric" min={1} step={1} required />
              </Field>
              <div className="col-span-12 md:col-span-4 flex items-end justify-end">
                <SubmitButton variant="secondary" className="w-full">
                  Add to pad
                </SubmitButton>
              </div>
            </FieldGrid>
          </RaiseBlock>
        </form>
      ) : (
        closedNote && (
          <RaiseBlock title="Prescribe a drug">
            <p className="text-[12px] leading-snug text-ink-3">{closedNote}</p>
          </RaiseBlock>
        )
      )}
    </Panel>
  );
}
