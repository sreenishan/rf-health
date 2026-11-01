import Link from "next/link";
import { ListPlus, Pill, ShieldAlert, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { TextLink } from "@/components/ui/card";
import { EmptyState, Panel } from "@/components/ui/panel";
import { STACK_660 } from "@/components/ui/stacked-table";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { VerificationChip } from "@/components/allergy-status";
import {
  ALLERGY_STATUS_LABEL,
  ALLERGY_TYPE_LABEL,
  SOURCE_LABEL,
  allergyDetail,
  verificationLabel,
  type LegacyAllergy,
} from "@/lib/allergy-list";
import { MEDICATION_STATUS_LABEL, medicationLine, medicationVerificationLabel } from "@/lib/medication-history";
import { cn, fmtDate } from "@/lib/utils";
import type { AllergyView, MedicationView } from "./history";

/**
 * The record's allergy list and medication history (consents plan, Phase 5,
 * B6), on the shared set: Panel, Table with STACK_660, EmptyState, Badge.
 * Presentation only: the caller decides who sees each section and who is
 * offered Add.
 */

/** "12 Mar 2024" from a date column (YYYY-MM-DD), or "". */
export function dayOf(v: string | null): string {
  return v ? fmtDate(new Date(`${v}T00:00:00+05:30`)) : "";
}

/** The registration text as it shows on the list: the text, its label, and Convert to List for a doctor. */
function RegistrationText({ patientId, legacy, canConvert }: { patientId: number; legacy: LegacyAllergy; canConvert: boolean }) {
  return (
    <div
      data-allergy-registration
      className="flex flex-col gap-[8px] border-b border-line px-gutter-sm py-[12px] sm:flex-row sm:items-center sm:justify-between sm:px-gutter"
    >
      <p className="flex min-w-0 flex-wrap items-center gap-x-[8px] gap-y-[4px] text-body-sm text-ink">
        <span className="microlabel">Registration text</span>
        <span className="min-w-0 break-words font-medium">{legacy.text}</span>
        <VerificationChip verification="unverified" label={legacy.label} />
      </p>
      {canConvert && (
        <Link href={`/patients/${patientId}/allergies/new?from=registration`} className={cn(buttonVariants({ variant: "secondary" }), "shrink-0")}>
          <Sparkles size={14} strokeWidth={2} aria-hidden />
          Convert to List
        </Link>
      )}
    </div>
  );
}

/**
 * Allergies: every allergy not entered in error (active first), with what it
 * is, the reaction and severity, who reported it and the verification chip
 * ("Verified by Dr X", "Patient-reported – not verified", "Refuted by Dr X",
 * struck through). The registration text shows above, labelled, until a doctor
 * converts exactly that text.
 */
export function AllergySection({
  patientId,
  rows,
  legacy,
  canAdd,
  canConvert,
}: {
  patientId: number;
  rows: AllergyView[];
  legacy: LegacyAllergy | null;
  canAdd: boolean;
  canConvert: boolean;
}) {
  const addLink = (
    <Link href={`/patients/${patientId}/allergies/new`} className={buttonVariants({ variant: "secondary" })}>
      <ListPlus size={14} strokeWidth={2} aria-hidden />
      Add Allergy
    </Link>
  );
  const S = STACK_660;
  return (
    <Panel
      title="Allergies"
      note="Each allergy with who reported it and whether a doctor verified it"
      bodyClassName="p-0"
      actions={canAdd && (rows.length > 0 || legacy) ? addLink : undefined}
    >
      {legacy && <RegistrationText patientId={patientId} legacy={legacy} canConvert={canConvert} />}
      {rows.length === 0 ? (
        <EmptyState
          icon={<ShieldAlert strokeWidth={1.5} />}
          title="No allergies on the list"
          message={
            canAdd
              ? "Add each allergy the patient, a relative or staff report. A doctor verifies it."
              : "The front desk, nurses and doctors add allergies; a doctor verifies them."
          }
          action={canAdd ? addLink : undefined}
        />
      ) : (
        <div className="@container">
          <Table role="table" className={S.table} data-allergy-list>
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader">Allergy</TH>
                <TH role="columnheader">Reaction</TH>
                <TH role="columnheader">Verification</TH>
                <TH role="columnheader">Status</TH>
                <TH role="columnheader">
                  <span className="sr-only">Open</span>
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map((a) => {
                const refuted = a.verification === "refuted";
                return (
                  <TR
                    key={a.id}
                    role="row"
                    className={S.row}
                    data-allergy-row={a.id}
                    data-row-verification={a.verification}
                    data-row-status={a.status}
                  >
                    <td role="cell" className={cn(S.cell, S.full, "text-body-sm")}>
                      <span className={cn("break-words font-semibold text-ink", refuted && "text-ink-3 line-through")}>{a.substance}</span>
                      <span className="mt-[2px] block text-caption text-ink-3">
                        {ALLERGY_TYPE_LABEL[a.allergyType]} · reported by {SOURCE_LABEL[a.source].toLowerCase()}
                        {a.reportedByName ? ` (${a.reportedByName})` : ""}
                      </span>
                    </td>
                    <td role="cell" data-label="Reaction" className={cn(S.cell, S.labelled, "text-body-sm text-ink-2")}>
                      <span className="break-words">{allergyDetail(a) || "Not recorded"}</span>
                    </td>
                    <td role="cell" data-label="Verification" className={cn(S.cell, S.labelled)}>
                      <VerificationChip verification={a.verification} label={verificationLabel(a)} />
                    </td>
                    <td role="cell" data-label="Status" className={cn(S.cell, S.labelled)}>
                      <Badge tone={a.status === "active" && !refuted ? "critical" : "neutral"}>{ALLERGY_STATUS_LABEL[a.status]}</Badge>
                    </td>
                    <td role="cell" className={cn(S.cell, S.end)}>
                      <TextLink href={`/allergies/${a.id}`}>View</TextLink>
                    </td>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </div>
      )}
    </Panel>
  );
}

/**
 * Current & past medications: the medication history (OD-16), current first,
 * with dose, frequency and route, when it started and stopped, the outside
 * prescriber, and whether a doctor verified it. Hospital prescriptions stay on
 * the Prescriptions tab.
 */
export function MedicationSection({ patientId, rows, canAdd }: { patientId: number; rows: MedicationView[]; canAdd: boolean }) {
  const addLink = (
    <Link href={`/patients/${patientId}/medications/new`} className={buttonVariants({ variant: "secondary" })}>
      <ListPlus size={14} strokeWidth={2} aria-hidden />
      Add Medication
    </Link>
  );
  const S = STACK_660;
  return (
    <Panel
      title="Current & Past Medications"
      note="Medicines taken outside this hospital's prescriptions, as reported"
      bodyClassName="p-0"
      actions={canAdd && rows.length > 0 ? addLink : undefined}
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={<Pill strokeWidth={1.5} />}
          title="No medication history"
          message={
            canAdd
              ? "Record the medicines the patient takes or took before, with dose and who prescribed them."
              : "The front desk, nurses and doctors record the medication history."
          }
          action={canAdd ? addLink : undefined}
        />
      ) : (
        <div className="@container">
          <Table role="table" className={S.table} data-medication-list>
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader">Medicine</TH>
                <TH role="columnheader">Taken</TH>
                <TH role="columnheader">Verification</TH>
                <TH role="columnheader">Status</TH>
                <TH role="columnheader">
                  <span className="sr-only">Open</span>
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map((m) => (
                <TR key={m.id} role="row" className={S.row} data-medication-row={m.id} data-row-status={m.status} data-row-verification={m.verification}>
                  <td role="cell" className={cn(S.cell, S.full, "text-body-sm")}>
                    <span className="break-words font-semibold text-ink">{medicationLine(m)}</span>
                    {m.prescriberText && <span className="mt-[2px] block text-caption text-ink-3">Prescribed by {m.prescriberText}</span>}
                  </td>
                  <td role="cell" data-label="Taken" className={cn(S.cell, S.labelled, "text-body-sm tnum text-ink-2")}>
                    {m.startDate || m.endDate
                      ? `${m.startDate ? dayOf(m.startDate) : "Start not known"}${m.endDate ? ` to ${dayOf(m.endDate)}` : ""}`
                      : "Dates not known"}
                  </td>
                  <td role="cell" data-label="Verification" className={cn(S.cell, S.labelled)}>
                    <VerificationChip verification={m.verification} label={medicationVerificationLabel(m)} />
                  </td>
                  <td role="cell" data-label="Status" className={cn(S.cell, S.labelled)}>
                    <Badge tone={m.status === "current" ? "info" : "neutral"}>{MEDICATION_STATUS_LABEL[m.status]}</Badge>
                    {m.status === "discontinued" && m.discontinuedReason && (
                      <span className="mt-[2px] block text-caption text-ink-3 break-words">{m.discontinuedReason}</span>
                    )}
                  </td>
                  <td role="cell" className={cn(S.cell, S.end)}>
                    <TextLink href={`/medications/${m.id}`}>View</TextLink>
                  </td>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </Panel>
  );
}
