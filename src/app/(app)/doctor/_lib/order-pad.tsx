import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { AlertTriangle } from "lucide-react";
import { db, drug, encounter, first, type Prescription } from "@/lib/db";
import { matchAllergies } from "@/lib/allergy-match";
import { allergySourceOf } from "@/lib/patient-allergies";
import { allergyOverridesOf } from "@/lib/allergy-overrides";
import { readRxDraft } from "@/lib/rx-draft";
import { RxLineAllergy } from "@/components/rx-allergy";
import { DRUG_FORMS } from "@/lib/constants";
import { drugLabel, unitNoun } from "@/lib/drug-identity";
import { inr } from "@/lib/money";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Select, Textarea } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { addLabOrder, addPrescription } from "@/app/actions/clinical";
import { ModalityTag } from "@/app/(app)/radiology/_lib/ui";
import { RADIOLOGY_STAGE_TONE } from "@/app/(app)/radiology/_lib/studies";
import { LAB_STAGE_TONE } from "@/app/(app)/lab/_lib/queries";
import { IMAGING_LAB_ORDER_STAGE, labStageWording, radiologyStageWording } from "@/lib/investigation-stage";
import { AddendaList, AmendedBadge, OriginalValue } from "@/components/result-corrections";
import { orderableInvestigations, type Investigation } from "./investigations";
import { abnormalWords, criticalFirst, criticalWords, hasReleasedCritical } from "./lab-pad";
import { PadEmpty, PadList, PadRow, RaiseBlock, SigToken } from "./clinical-ui";
import { RxFields, type PadDrug } from "./rx-fields";

/**
 * The order pad the consultation screen and the inpatient chart share: what is
 * on order for the encounter, and (while the visit is open and the signed-in
 * role may order) the form that raises the next one. Each form is its own
 * sibling `<form>`, never nested in the note, so raising an order can never
 * carry an unsaved note with it.
 *
 * Each investigation links to its report once there is one. A lab result
 * amended after release says "Amended", with each amended value and the value
 * first released; a signed imaging report shows its impression with any
 * addenda beneath it (GAP-008).
 *
 * UI-22: each laboratory test also shows where it stands at the laboratory
 * (Ordered, Sample Collected, Result Entered, released) and, once released, its
 * critical values in words ("Critical: Potassium 6.9 mmol/L") and how many
 * other values are out of range ("Abnormal 2"); a test holding a critical value
 * leads the pad, tinted, with a red edge. Display only.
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
      note={
        rows.length > 0 && (
          <span className="tnum">
            {rows.length} ordered · {inr(total)}
          </span>
        )
      }
      bodyClassName="p-0"
    >
      {rows.length > 0 ? (
        <PadList>
          {/* UI-22: a test holding a released critical value leads the pad. */}
          {criticalFirst(rows).map((r, i) => (
            <PadRow
              key={r.key}
              index={i + 1}
              className={
                hasReleasedCritical(r)
                  ? "bg-critical-soft/60 shadow-[inset_3px_0_0_var(--color-critical)]"
                  : undefined
              }
            >
              <div className="flex items-baseline justify-between gap-[8px]">
                <span className="text-body-sm font-medium text-ink">{r.name}</span>
                <span className="tnum shrink-0 text-body-sm text-ink-2">{inr(r.rate)}</span>
              </div>
              <div className="mt-[4px] flex flex-wrap items-center gap-[6px] text-caption tnum text-ink-3">
                {r.kind === "imaging" ? (
                  <>
                    <ModalityTag modality={r.modality ?? "Imaging"} />
                    {/* Where the study stands (1.2d): "Not performed yet", "Performed, awaiting report", "Reported". */}
                    {r.stage ? (
                      <Badge tone={RADIOLOGY_STAGE_TONE[r.stage] ?? "neutral"} dot>
                        {radiologyStageWording(r.stage)}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">{IMAGING_LAB_ORDER_STAGE}</Badge>
                    )}
                  </>
                ) : (
                  <>
                    {/* UI-22: a released critical value first, in words; then where the
                        test stands at the laboratory; then how many other released
                        values are out of range. */}
                    {r.releasedFlags?.critical.map((v, k) => (
                      <Badge key={k} tone="critical" icon={<AlertTriangle strokeWidth={2.25} />}>
                        {criticalWords(v)}
                      </Badge>
                    ))}
                    <span className="font-medium text-ink-2">Laboratory</span>
                    {/* Where the test stands (1.2d): "Sample not collected yet", "Sample collected",
                        "Result entered, awaiting release", "Released". No value before release. */}
                    {r.labStage && (
                      <Badge tone={LAB_STAGE_TONE[r.labStage]} dot>
                        {labStageWording(r.labStage)}
                      </Badge>
                    )}
                    {r.releasedFlags && r.releasedFlags.abnormal > 0 && (
                      <Badge tone="warn" dot>
                        {abnormalWords(r.releasedFlags.abnormal)}
                      </Badge>
                    )}
                  </>
                )}
                {r.amendedAt && <AmendedBadge />}
                <span>
                  Ordered {fmtRaised(r.orderedAt, raised)}
                  {r.orderedByName && <span data-ordered-by> by {r.orderedByName}</span>}
                </span>
                {r.reportHref && (
                  <Link href={r.reportHref} className="font-medium text-accent hover:underline">
                    View report
                  </Link>
                )}
              </div>
              {r.amendments.length > 0 && (
                <ul className="mt-[4px] space-y-[2px]">
                  {r.amendments.map((v) => (
                    <li key={v.resultId} data-amended-value className="text-caption text-ink">
                      {v.analyte}:{" "}
                      <span className="font-semibold tnum">
                        {v.value}
                        {v.unit ? ` ${v.unit}` : ""}
                      </span>
                      <OriginalValue original={v.original} unit={v.unit} wrap={!v.unit} />
                    </li>
                  ))}
                </ul>
              )}
              {r.impression && (
                <p className="mt-[4px] text-caption text-ink-2">
                  <span className="font-medium text-ink">Impression:</span> {r.impression}
                </p>
              )}
              <AddendaList addenda={r.addenda} variant="compact" />
            </PadRow>
          ))}
        </PadList>
      ) : (
        <PadEmpty>{empty}</PadEmpty>
      )}
      {rows.some((r) => r.kind === "imaging") && (
        // The Radiology desk can register a study on a visit too. A doctor's order
        // records the doctor (0018); an older order and a desk's study do not.
        <p className="border-t border-line px-gutter py-[10px] text-caption text-ink-3">
          Imaging includes any study the Radiology desk registered on this visit. The ordering doctor
          is named where it was recorded.
        </p>
      )}

      {options ? (
        <form key={`inv-${rows.length}`} action={addLabOrder}>
          <SubmissionToken />
          <input type="hidden" name="encounterId" value={encounterId} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <RaiseBlock title="Raise an investigation">
            <FieldGrid className="gap-y-[12px]">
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
            <p className="text-label text-ink-3">{closedNote}</p>
          </RaiseBlock>
        )
      )}
    </Panel>
  );
}

/* ── Prescription ────────────────────────────────────────────────────────── */

/**
 * The prescription pad. The drug is chosen from the drug master (the line
 * then carries the item's id, which is what pharmacy issues), or written as a
 * drug the pharmacy does not stock. Drug, dose, frequency, duration and
 * quantity start empty and are required: whatever is stored is what the
 * prescriber chose, never a default they did not change. The quantity is in
 * the drug's dispensing unit, named on the pad and on each line.
 *
 * A prescription line records no prescriber (there is no author column), so the
 * pad lists drugs without naming who added each one.
 *
 * Allergies (OD-5): each line says which of the patient's allergies it matches
 * now (so an allergy recorded after the line was written shows too) and every
 * reason given to override the warning, the doctor's and a pharmacist's
 * (OD-5c). The form warns while the drug is chosen (RxFields).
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
  // The drug master: the pad's choices, and each line's dispensing unit.
  const master = await db.select().from(drug).orderBy(asc(drug.name));
  const byId = new Map(master.map((d) => [d.id, d]));
  const padDrugs: PadDrug[] = master.map((d) => ({
    id: d.id,
    name: d.name,
    form: d.form,
    strength: d.strength,
    label: drugLabel(d),
  }));
  // The unit is the prescriber's only when they chose the item: a line written
  // as free text (or before items were recorded) states none, and a stock item
  // the pharmacy chose for it later does not supply one.
  const unitOf = (r: Prescription): string | null => {
    const d = r.drugId != null ? byId.get(r.drugId) : undefined;
    return d ? unitNoun(d.form, r.quantity) : null;
  };
  const enc = await db.select({ patientId: encounter.patientId }).from(encounter).where(eq(encounter.id, encounterId)).then(first);
  const allergies = enc ? await allergySourceOf(enc.patientId) : { rows: [], legacyText: null };
  const overrides = await allergyOverridesOf(rxs.map((r) => r.id));
  // A line is matched by what was written and by the stock item it is issued from.
  const lineMatches = (r: Prescription) => {
    const item = r.drugId ?? r.mappedDrugId;
    const d = item != null ? byId.get(item) : undefined;
    return matchAllergies({ drugId: item, drugName: d && r.drugId == null ? `${r.drugName} ${drugLabel(d)}` : r.drugName }, allergies);
  };
  const draft = canPrescribe ? await readRxDraft(encounterId) : null;

  return (
    <Panel
      title={title}
      note={
        rxs.length > 0 && (
          <span className="tnum">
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
              <div className="flex items-baseline justify-between gap-[8px]">
                <span className="text-body-sm font-medium text-ink">{r.drugName}</span>
                <span className="microlabel shrink-0 tnum">
                  Qty {r.quantity}
                  {unitOf(r) ? ` ${unitOf(r)}` : ""}
                </span>
              </div>
              <div className="mt-[4px] flex flex-wrap items-center gap-[6px] text-caption text-ink-2">
                <span className="tnum">{r.dose}</span>
                <SigToken>{r.frequency}</SigToken>
                <span className="text-ink-3">for {r.duration}</span>
                <span className="tnum text-ink-3">· Added {fmtDateTime(r.orderedAt)}</span>
              </div>
              <RxLineAllergy matches={lineMatches(r)} overrides={overrides.get(r.id) ?? []} />
            </PadRow>
          ))}
        </PadList>
      ) : (
        <PadEmpty>{empty}</PadEmpty>
      )}

      {canPrescribe ? (
        <form key={`rx-${rxs.length}-${draft?.n ?? ""}`} action={addPrescription}>
          {/* Sent twice ("Add it again" ticked or not), the form adds one line. */}
          <SubmissionToken />
          <input type="hidden" name="encounterId" value={encounterId} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <RaiseBlock title="Prescribe a drug">
            <RxFields
              drugs={padDrugs}
              formOrder={DRUG_FORMS}
              lines={rxs.map((r) => ({ drugId: r.drugId ?? r.mappedDrugId, drugName: r.drugName }))}
              allergies={allergies}
              draft={draft}
            />
            <div className="mt-[12px] flex justify-end">
              <SubmitButton variant="secondary" className="w-full md:w-auto">
                Add to pad
              </SubmitButton>
            </div>
          </RaiseBlock>
        </form>
      ) : (
        closedNote && (
          <RaiseBlock title="Prescribe a drug">
            <p className="text-label text-ink-3">{closedNote}</p>
          </RaiseBlock>
        )
      )}
    </Panel>
  );
}
