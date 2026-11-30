import { Lock, PenLine } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { NoteDraftKeeper } from "@/components/note-draft-keeper";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { DOSE_OPTIONS, DURATION_OPTIONS, FREQUENCY_OPTIONS } from "@/lib/prescribing";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import {
  ADDENDUM_MAX,
  DISCHARGE_TYPE_CODES,
  DISCHARGE_TYPE_LABEL,
  MEDICATION_ROWS_EXTRA,
  MEDICATION_ROWS_MAX,
  SUMMARY_ADDENDUM_REASONS,
  SUMMARY_STATUS_LABEL,
  SUMMARY_STATUS_TONE,
  SUMMARY_TEXT_FIELDS,
  deathAtValue,
  frequencyLabel,
  signingGap,
  type SummaryFilter,
} from "@/lib/discharge";
import type { SummaryRecord } from "@/lib/discharge-data";
import {
  addDischargeSummaryAddendum,
  saveDischargeSummaryDraft,
  signDischargeSummary,
} from "@/app/actions/discharge-summary";
import { NoteActionBar } from "@/app/(app)/doctor/_lib/clinical-ui";

/**
 * The discharge summary's pieces on screen (hospital feedback step 3): its
 * status badge, the read-only view, the doctor's draft form, the sign form and
 * the addenda. Server components; the forms post to
 * @/app/actions/discharge-summary, which check every role and value again.
 */

export function SummaryStatusBadge({ status }: { status: SummaryFilter }) {
  return (
    <Badge tone={SUMMARY_STATUS_TONE[status]} dot>
      {SUMMARY_STATUS_LABEL[status]}
    </Badge>
  );
}

/** The version a form is drawn on (the summary's last save), echoed back as `basis`. */
export function summaryBasis(record: SummaryRecord | undefined): string {
  return record ? String(record.summary.updatedAt.getTime()) : "new";
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line px-gutter py-[12px] first:border-t-0">
      <h3 className="microlabel mb-[4px]">{title}</h3>
      <div className="whitespace-pre-line text-body text-ink">{children}</div>
    </section>
  );
}

/** A summary as it stands (any status), read only. */
export function SummaryView({ record }: { record: SummaryRecord }) {
  const s = record.summary;
  return (
    <div>
      <Block title="Discharge Type">{s.dischargeType ? DISCHARGE_TYPE_LABEL[s.dischargeType] : "Not chosen yet"}</Block>
      {s.dischargeType === "death" && (
        <Block title="Death">
          {`Date and time of death: ${fmtDateTime(s.deathAt)}\nImmediate cause: ${s.deathImmediateCause ?? "–"}\nUnderlying cause: ${s.deathUnderlyingCause ?? "–"}`}
        </Block>
      )}
      {SUMMARY_TEXT_FIELDS.filter((f) => s[f.key]).map((f) => (
        <Block key={f.key} title={f.label}>
          {s[f.key]}
        </Block>
      ))}
      <Block title="Discharge Medication">
        {record.medications.length === 0 ? (
          "None written"
        ) : (
          <ol className="list-decimal space-y-[2px] pl-[18px]">
            {record.medications.map((m) => (
              <li key={m.id}>
                <span className="font-medium">{m.drugName}</span> · {m.dose} · {frequencyLabel(m.frequency)} · {m.duration}
                {m.notes ? ` · ${m.notes}` : ""}
              </li>
            ))}
          </ol>
        )}
      </Block>
      {(s.followUpDate || record.followUpConsultantName) && (
        <Block title="Follow-up">
          {[s.followUpDate ? fmtDate(new Date(`${s.followUpDate}T00:00:00`)) : null, record.followUpConsultantName]
            .filter(Boolean)
            .join(" · ")}
        </Block>
      )}
    </div>
  );
}

/** The addenda beneath a signed summary, newest first (`summaryOfAdmission`). */
export function SummaryAddenda({ record }: { record: SummaryRecord }) {
  if (record.addenda.length === 0) return null;
  return (
    <ul className="divide-y divide-line border-t border-line">
      {record.addenda.map((a) => (
        <li key={a.id} className="bg-surface-2 px-gutter py-[12px]">
          <p className="microlabel">
            Addendum · {a.reason} · {a.authorName ?? "Signer not recorded"} · {fmtDateTime(a.createdAt)}
          </p>
          <p className="mt-[4px] whitespace-pre-line text-body text-ink">{a.text}</p>
        </li>
      ))}
    </ul>
  );
}

/** The doctor's addendum form beneath a signed summary. */
export function SummaryAddendumForm({ summaryId }: { summaryId: number }) {
  return (
    <form action={addDischargeSummaryAddendum} className="border-t border-line px-gutter py-[14px]">
      <NoImplicitSubmit />
      <SubmissionToken />
      <input type="hidden" name="summaryId" value={summaryId} />
      <FieldGrid>
        <Field label="Reason" span={12} required>
          <Select name="reason" defaultValue="" required>
            <option value="" disabled>
              Choose a reason…
            </option>
            {SUMMARY_ADDENDUM_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Addendum" span={12} required>
          <Textarea
            name="text"
            required
            minLength={10}
            maxLength={ADDENDUM_MAX}
            rows={3}
            placeholder="What is corrected or added, and why"
            className={PROMPT_PLACEHOLDER}
          />
        </Field>
      </FieldGrid>
      <div className="mt-[12px] flex justify-end">
        <SubmitButton variant="secondary">
          <PenLine size={14} />
          Sign Addendum
        </SubmitButton>
      </div>
    </form>
  );
}

export type ConsultantOption = { id: number; name: string; department: string };
export type DrugOption = { id: number; label: string };

/**
 * The draft form. Every field optional while a draft; Save Draft never
 * discharges. The take-home medicines are rows shaped as prescription lines:
 * the drug written or picked from the drug master's names (a list the field
 * suggests), and the dose, frequency and duration from the pad's own lists.
 */
export function SummaryDraftForm({
  admissionId,
  record,
  consultants,
  drugs,
  draftKey,
  carry,
}: {
  admissionId: number;
  record: SummaryRecord | undefined;
  consultants: ConsultantOption[];
  drugs: DrugOption[];
  draftKey: string;
  /** What the chart already holds, offered line by line (ChartCarryOver); nothing is pre-filled. */
  carry?: React.ReactNode;
}) {
  const s = record?.summary;
  const meds = record?.medications ?? [];
  const rows = Math.min(meds.length + MEDICATION_ROWS_EXTRA, MEDICATION_ROWS_MAX);
  const basis = summaryBasis(record);
  const listId = `summary-drugs-${admissionId}`;
  return (
    <form action={saveDischargeSummaryDraft}>
      <NoImplicitSubmit />
      <SubmissionToken />
      <input type="hidden" name="admissionId" value={admissionId} />
      <input type="hidden" name="basis" value={basis} />
      <input type="hidden" name="f_medRows" value={rows} />
      {/* Keeps unsaved typing through a refused save; spent once the draft is saved (the basis moves). */}
      <NoteDraftKeeper draftKey={draftKey} version={basis} />
      {carry}
      <div className="px-gutter py-[16px]">
        <FieldGrid>
          <Field label="Discharge Type" span={6} hint="Required to sign.">
            <Select name="f_dischargeType" defaultValue={s?.dischargeType ?? ""}>
              <option value="">Choose a discharge type…</option>
              {DISCHARGE_TYPE_CODES.map((c) => (
                <option key={c} value={c}>
                  {DISCHARGE_TYPE_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date and Time of Death" span={6} hint="Only for a death: then required, with both causes.">
            <Input type="datetime-local" name="f_deathAt" defaultValue={deathAtValue(s?.deathAt ?? null)} className="tnum" />
          </Field>
          <Field label="Immediate Cause of Death" span={6} hint="Only for a death.">
            <Input name="f_deathImmediateCause" defaultValue={s?.deathImmediateCause ?? ""} maxLength={500} />
          </Field>
          <Field label="Underlying Cause of Death" span={6} hint="Only for a death.">
            <Input name="f_deathUnderlyingCause" defaultValue={s?.deathUnderlyingCause ?? ""} maxLength={500} />
          </Field>
          {SUMMARY_TEXT_FIELDS.map((f) => (
            <Field
              key={f.key}
              label={f.label}
              span={12}
              hint={
                f.key === "finalDiagnosis" || f.key === "courseInHospital"
                  ? "Required to sign."
                  : f.key === "conditionAtDischarge"
                    ? "Required to sign, except for a death."
                    : undefined
              }
            >
              <Textarea
                name={`f_${f.key}`}
                rows={f.key === "courseInHospital" ? 5 : 2}
                defaultValue={s?.[f.key] ?? ""}
                placeholder={f.prompt}
                className={PROMPT_PLACEHOLDER}
              />
            </Field>
          ))}
          <Field label="Follow-up Date" span={6} hint="Optional.">
            <Input type="date" name="f_followUpDate" defaultValue={s?.followUpDate ?? ""} className="tnum" />
          </Field>
          <Field label="Follow-up Consultant" span={6} hint="Optional.">
            <Select name="f_followUpConsultantId" defaultValue={s?.followUpConsultantId ? String(s.followUpConsultantId) : ""}>
              <option value="">Choose a consultant…</option>
              {consultants.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.department}
                </option>
              ))}
            </Select>
          </Field>
        </FieldGrid>
      </div>

      <div className="border-t border-line px-gutter py-[16px]">
        <h3 className="text-card-title font-semibold text-ink">Discharge Medication</h3>
        <p className="mt-[2px] text-caption text-ink-3">
          One medicine per row; a blank row is left out. Pick the drug from the suggestions to link it to the
          pharmacy&apos;s item, or write a drug the pharmacy does not stock.
        </p>
        <datalist id={listId}>
          {drugs.map((d) => (
            <option key={d.id} value={d.label} />
          ))}
        </datalist>
        <ol className="mt-[12px] space-y-[12px]">
          {Array.from({ length: rows }, (_, i) => {
            const m = meds[i];
            return (
              <li key={i} className="rounded-[10px] border border-line px-[12px] py-[10px]">
                <span className="microlabel">Medicine {i + 1}</span>
                <FieldGrid className="mt-[6px]">
                  <Field label="Drug" span={12}>
                    <Input name={`f_medDrug_${i}`} list={listId} defaultValue={m?.drugName ?? ""} maxLength={120} />
                  </Field>
                  <Field label="Dose" span={3}>
                    <Select name={`f_medDose_${i}`} defaultValue={m?.dose ?? ""}>
                      <option value="">Choose a dose…</option>
                      {DOSE_OPTIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Frequency" span={3}>
                    <Select name={`f_medFrequency_${i}`} defaultValue={m?.frequency ?? ""}>
                      <option value="">Choose a frequency…</option>
                      {FREQUENCY_OPTIONS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Duration" span={3}>
                    <Select name={`f_medDuration_${i}`} defaultValue={m?.duration ?? ""}>
                      <option value="">Choose a duration…</option>
                      {DURATION_OPTIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Route / Notes" span={3} hint="Optional.">
                    <Input name={`f_medNotes_${i}`} defaultValue={m?.notes ?? ""} maxLength={200} />
                  </Field>
                </FieldGrid>
              </li>
            );
          })}
        </ol>
      </div>

      <NoteActionBar
        note={
          <>
            <Lock size={12} className="shrink-0" />
            Saving keeps this as a draft. Nothing is discharged; sign it when it is complete.
          </>
        }
      >
        <SubmitButton variant="secondary">Save Draft</SubmitButton>
      </NoteActionBar>
    </form>
  );
}

/** Sign the draft as last saved: a separate form, so a click signs exactly what is on record. */
export function SummarySignForm({ admissionId, record }: { admissionId: number; record: SummaryRecord }) {
  const gap = signingGap(record.summary);
  return (
    <form action={signDischargeSummary} className="flex flex-wrap items-center justify-between gap-[12px] px-gutter py-[14px]">
      <NoImplicitSubmit />
      <SubmissionToken />
      <input type="hidden" name="admissionId" value={admissionId} />
      <input type="hidden" name="basis" value={summaryBasis(record)} />
      <p className="max-w-[60ch] text-label text-ink-2">
        {gap ??
          "Signing locks the summary as last saved (save your changes first). After that it is corrected only by an addendum, and the patient can be discharged."}
      </p>
      <SubmitButton disabled={!!gap}>
        <PenLine size={14} />
        Sign Discharge Summary
      </SubmitButton>
    </form>
  );
}
