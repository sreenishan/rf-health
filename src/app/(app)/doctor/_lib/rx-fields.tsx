"use client";

import { useMemo, useState } from "react";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { AllergyMatchList, AllergyWarningBox } from "@/components/rx-allergy";
import { ALLERGY_WARNING, OVERRIDE_REASON_MAX, allergyAck, matchAllergies, type AllergySource } from "@/lib/allergy-match";
import type { RxDraft } from "@/lib/rx-draft";
import { samePrescribedDrug, type DrugLike, type RxLineRef } from "@/lib/drug-identity";
import {
  DOSE_OPTIONS,
  DRUG_NAME_MAX,
  DURATION_OPTIONS,
  FREQUENCY_OPTIONS,
  NOT_STOCKED,
  maxQuantity,
  quantityLabel,
} from "@/lib/prescribing";

/**
 * The prescription pad's fields. The drug is chosen from the drug master (the
 * hospital pharmacy's own items, grouped by form), so the line carries the
 * item's id and pharmacy issues exactly that item. A drug the pharmacy does not
 * stock is written under "Not stocked here". Nothing starts chosen: the drug,
 * dose, frequency, duration and quantity are all the prescriber's.
 *
 * Client-side only for what the prescriber should see while choosing: the
 * quantity's unit ("Quantity (tablets)", the unit pharmacy issues in), the free
 * text box for a drug not stocked, and the confirmation a second line of a drug
 * already on this prescription needs, and the allergy warning (OD-5): the
 * chosen drug is matched against the patient's allergies as it is chosen, and
 * a match asks for the reason to prescribe it anyway, bound to exactly those
 * matches. The server re-checks all of it. `draft` brings the pad back with
 * what was chosen when the server refused a line for an allergy, so the
 * warning shows even in a browser without script.
 */

export type PadDrug = DrugLike & { label: string };

export function RxFields({
  drugs,
  formOrder,
  lines,
  allergies,
  draft = null,
}: {
  drugs: PadDrug[];
  /** Form groups in the order the pad lists them. */
  formOrder: readonly string[];
  /** This encounter's lines, each with its stock item where it has one. */
  lines: RxLineRef[];
  /** The patient's allergy rows and registration text, for the warning. */
  allergies: AllergySource;
  draft?: RxDraft | null;
}) {
  const [choice, setChoice] = useState(draft?.drugId ?? "");
  const [freeText, setFreeText] = useState(draft?.drugName ?? "");

  const byId = useMemo(() => new Map(drugs.map((d) => [d.id, d])), [drugs]);
  const chosen = choice && choice !== NOT_STOCKED ? byId.get(Number(choice)) ?? null : null;
  const notStocked = choice === NOT_STOCKED;

  const groups = useMemo(() => {
    const known = formOrder.filter((f) => drugs.some((d) => d.form === f));
    const other = [...new Set(drugs.map((d) => d.form))].filter((f) => !formOrder.includes(f)).sort();
    return [...known, ...other].map((form) => ({ form, items: drugs.filter((d) => d.form === form) }));
  }, [drugs, formOrder]);

  const duplicate = useMemo(() => {
    if (chosen) return samePrescribedDrug({ drugId: chosen.id, drugName: chosen.label }, lines, byId);
    if (notStocked && freeText.trim()) return samePrescribedDrug({ drugId: null, drugName: freeText.trim() }, lines, byId);
    return null;
  }, [chosen, notStocked, freeText, lines, byId]);

  const form = chosen?.form ?? null;

  const rxLine = chosen
    ? { drugId: chosen.id, drugName: chosen.label }
    : notStocked && freeText.trim()
      ? { drugId: null, drugName: freeText.replace(/\s+/g, " ").trim() }
      : null;
  // A handful of rows and a short list of classes: cheap enough to run on every render.
  const matches = rxLine ? matchAllergies(rxLine, allergies) : [];
  const ack = rxLine ? allergyAck(rxLine, matches) : "";

  return (
    <FieldGrid className="gap-y-[12px]">
      <Field label="Drug" span={12} required>
        <Select name="drugId" value={choice} onChange={(e) => setChoice(e.target.value)} required>
          <option value="" disabled>
            Choose from the hospital pharmacy…
          </option>
          {groups.map((g) => (
            <optgroup key={g.form} label={g.form}>
              {g.items.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </optgroup>
          ))}
          <optgroup label="Not stocked here">
            <option value={NOT_STOCKED}>A drug not in this list (write its name)</option>
          </optgroup>
        </Select>
      </Field>
      {notStocked && (
        <Field
          label="Drug not stocked here"
          span={12}
          required
          hint="Name, form and strength, as it should print. It is dispensed outside unless the pharmacy chooses a stock item for it."
        >
          <Input
            name="drugName"
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            maxLength={DRUG_NAME_MAX}
            required
            autoComplete="off"
          />
        </Field>
      )}
      {/* Sized for the pad at its narrowest (the side column at 1280, about 330px of
          fields): a closed select cannot wrap, so Dose and Duration take half the
          row and Frequency, whose choices are the longest, the whole row. Every
          choice and "Choose…" then shows whole. */}
      <Field label="Dose" span={6} required>
        <Select name="dose" defaultValue={draft?.dose ?? ""} required>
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
      <Field label="Frequency" span={12} required>
        <Select name="frequency" defaultValue={draft?.frequency ?? ""} required>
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
      <Field label="Duration" span={6} required>
        <Select name="duration" defaultValue={draft?.duration ?? ""} required>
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
      <Field label={quantityLabel(form, chosen !== null || notStocked)} span={6} required>
        <Input
          name="quantity"
          type="number"
          inputMode="numeric"
          min={1}
          max={maxQuantity(form)}
          step={1}
          defaultValue={draft?.quantity ?? ""}
          required
        />
      </Field>
      {matches.length > 0 && (
        <AllergyWarningBox title={ALLERGY_WARNING.title} className="col-span-12">
          <AllergyMatchList matches={matches} />
          <input type="hidden" name="allergyAck" value={ack} />
          <Field label={ALLERGY_WARNING.reasonLabel} span={12} required hint={ALLERGY_WARNING.reasonHint}>
            {/* Keyed by what the warning showed: a reason typed for one drug never carries over to another. */}
            <Textarea key={ack} name="allergyOverrideReason" rows={2} maxLength={OVERRIDE_REASON_MAX} required autoComplete="off" />
          </Field>
        </AllergyWarningBox>
      )}
      {duplicate && (
        <div className="col-span-12 rounded-control border border-warn-border bg-warn-soft px-[12px] py-[8px]">
          <p className="text-caption text-ink-2">
            {duplicate.drugName} is already on this prescription.
          </p>
          <label className="mt-[6px] flex cursor-pointer items-start gap-[8px] text-label font-medium text-ink">
            <input
              type="checkbox"
              name="confirmDuplicate"
              value="yes"
              required
              className="mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
            />
            Add it again as a second line
          </label>
        </div>
      )}
    </FieldGrid>
  );
}
