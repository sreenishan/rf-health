import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import {
  ALLERGY_TYPES,
  ALLERGY_TYPE_LABEL,
  NOTES_MAX,
  REACTION_MAX,
  REPORTER_MAX,
  REPORT_SOURCES,
  SEVERITIES,
  SEVERITY_LABEL,
  SOURCE_LABEL,
  SUBSTANCE_MAX,
} from "@/lib/allergy-list";
import { DOSE_MAX, FREQUENCY_MAX, MED_NAME_MAX, PRESCRIBER_MAX, ROUTES, ROUTE_LABEL } from "@/lib/medication-history";

/**
 * The fields of the allergy and medication forms (Add and the correction on
 * each row's screen), so both read and post the same names the actions read
 * (allergyInput, medicationInput). No clinical value is ever pre-filled on a
 * new row: the type, severity and reporter start unchosen.
 */

/** A tickable tile: the whole box is the label, as on the consent forms. */
export const TICK_TILE =
  "flex cursor-pointer items-start gap-[12px] rounded-control border border-control-border bg-surface p-[12px] shadow-field hover:border-control-border-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:border-accent";
export const TICK = "mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]";

export type Defaults = Partial<Record<string, string>>;

/** "Verified now": a doctor only, checked against what was reported. */
export function VerifiedNowTile({ label, defaultChecked }: { label: string; defaultChecked?: boolean }) {
  return (
    <label className={TICK_TILE} data-verified-now>
      <input type="checkbox" name="verifiedNow" value="yes" defaultChecked={defaultChecked} className={TICK} />
      <span className="text-body text-ink">{label}</span>
    </label>
  );
}

export function AllergyFields({ d, legacySource }: { d: Defaults; legacySource?: boolean }) {
  return (
    <FieldGrid>
      <Field label="Type" required span={4}>
        <Select name="allergyType" required defaultValue={d.allergyType ?? ""}>
          <option value="" disabled>
            Choose the type
          </option>
          {ALLERGY_TYPES.map((t) => (
            <option key={t} value={t}>
              {ALLERGY_TYPE_LABEL[t]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Substance" required span={8} hint="The drug, food or other substance, for example Penicillin.">
        <Input name="substance" required maxLength={SUBSTANCE_MAX} autoComplete="off" defaultValue={d.substance ?? ""} />
      </Field>
      <Field label="Reaction" span={8} hint="What happens, for example rash or breathlessness.">
        <Input name="reaction" maxLength={REACTION_MAX} autoComplete="off" defaultValue={d.reaction ?? ""} />
      </Field>
      <Field label="Severity" required span={4}>
        <Select name="severity" required defaultValue={d.severity ?? ""}>
          <option value="" disabled>
            Choose the severity
          </option>
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {SEVERITY_LABEL[s]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Date it started" span={4} hint="If known.">
        <Input name="onsetDate" type="date" defaultValue={d.onsetDate ?? ""} />
      </Field>
      {legacySource ? (
        <input type="hidden" name="source" value="legacy_registration" />
      ) : (
        <>
          <Field label="Reported by" required span={4}>
            <Select name="source" required defaultValue={d.source ?? ""}>
              <option value="" disabled>
                Choose who reported it
              </option>
              {REPORT_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {SOURCE_LABEL[s]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Name of the person who reported it" span={4} hint="Required for a guardian or relative.">
            <Input name="reportedByName" maxLength={REPORTER_MAX} autoComplete="off" defaultValue={d.reportedByName ?? ""} />
          </Field>
        </>
      )}
      <Field label="Notes" span={12}>
        <Textarea name="notes" maxLength={NOTES_MAX} rows={2} defaultValue={d.notes ?? ""} />
      </Field>
    </FieldGrid>
  );
}

export function MedicationFields({ d }: { d: Defaults }) {
  return (
    <FieldGrid>
      <Field label="Medicine" required span={6} hint="The name as the patient or the label gives it.">
        <Input name="drugName" required maxLength={MED_NAME_MAX} autoComplete="off" defaultValue={d.drugName ?? ""} />
      </Field>
      <Field label="Dose" span={3} hint="For example 500 mg.">
        <Input name="dose" maxLength={DOSE_MAX} autoComplete="off" defaultValue={d.dose ?? ""} />
      </Field>
      <Field label="Frequency" span={3} hint="For example twice daily.">
        <Input name="frequency" maxLength={FREQUENCY_MAX} autoComplete="off" defaultValue={d.frequency ?? ""} />
      </Field>
      <Field label="Route" span={4}>
        <Select name="route" defaultValue={d.route ?? ""}>
          <option value="">Not known</option>
          {ROUTES.map((r) => (
            <option key={r} value={r}>
              {ROUTE_LABEL[r]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Started" span={4} hint="If known.">
        <Input name="startDate" type="date" defaultValue={d.startDate ?? ""} />
      </Field>
      <Field label="Stopped" span={4} hint="Leave blank while it is still taken.">
        <Input name="endDate" type="date" defaultValue={d.endDate ?? ""} />
      </Field>
      <Field label="Prescribed by" span={6} hint="The outside doctor or clinic, if known.">
        <Input name="prescriberText" maxLength={PRESCRIBER_MAX} autoComplete="off" defaultValue={d.prescriberText ?? ""} />
      </Field>
      <Field label="Reported by" required span={6}>
        <Select name="source" required defaultValue={d.source ?? ""}>
          <option value="" disabled>
            Choose who reported it
          </option>
          {REPORT_SOURCES.map((s) => (
            <option key={s} value={s}>
              {SOURCE_LABEL[s]}
            </option>
          ))}
        </Select>
      </Field>
    </FieldGrid>
  );
}
