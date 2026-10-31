import Link from "next/link";
import { notFound } from "next/navigation";
import { FileCheck2 } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { recordReportDeliveryConsent } from "@/app/actions/consents";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import {
  DELIVERY_METHODS,
  DELIVERY_METHOD_HINT,
  DELIVERY_METHOD_LABEL,
  DELIVERY_SCOPES,
  DELIVERY_SCOPE_LABEL,
  GUARDIAN_AGE,
  GUARDIAN_REASONS,
  GUARDIAN_REASON_LABEL,
  NAME_MAX,
  NOT_AVAILABLE_YET,
  REPORT_DELIVERY_CONSENT,
  SIGNER_LABEL,
  SIGNER_TYPES,
  deliveryMethodApproved,
  freeScopes,
  reportDeliveryNo,
  scopesOverlap,
  signingTimeValue,
} from "@/lib/consents";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FormFooter } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { reportDeliveryOf } from "@/app/(app)/consents/_lib/queries";
import { DraftWordingBadge } from "@/app/(app)/consents/_lib/ui";

export const dynamic = "force-dynamic";

/** A tickable tile: the whole box is the label, as on the other consent forms. */
const TICK_TILE =
  "flex cursor-pointer items-start gap-[12px] rounded-control border border-control-border bg-surface p-[12px] shadow-field hover:border-control-border-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:border-accent";
/** A tile that cannot be chosen: a method not available yet, or reports already covered. */
const TILE_OFF = "cursor-not-allowed bg-surface-2 text-ink-3 hover:border-control-border";
const TICK = "mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]";

const SIGNER_HINT: Record<(typeof SIGNER_TYPES)[number], string> = {
  patient: "The patient chose and signed.",
  guardian: `A parent, relative or legal guardian signed: a patient under ${GUARDIAN_AGE}, or one who cannot consent.`,
};

/**
 * Record Report Delivery Preference (Phase 7; OD-6, B5: the front desk and
 * doctors). Which reports it covers (laboratory, imaging, or all), the method
 * (collect in person is the only one in use; SMS, email and a patient portal
 * are shown as not available yet and cannot be chosen), the mobile number on
 * the patient's record (kept with it, never typed, nothing sent to it), who
 * signed the paper form, when, and the staff attestation. Reports already
 * covered by an active consent cannot be chosen again until it is revoked.
 * Opened only by the roles of recordReportDeliveryConsent (ACTION_SCREENS in
 * @/lib/access).
 */
export default async function NewReportDeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const patientId = parseId((await params).id);
  if (!patientId) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();

  const active = (await reportDeliveryOf(p.id)).filter((r) => r.status === "active");
  const free = freeScopes(active.map((r) => r.scope));
  const chosenScope = free.includes("all") ? "all" : free[0];
  const now = new Date();
  const guardianNeeded = p.age < GUARDIAN_AGE;
  const back = `/patients/${p.id}?tab=consents`;

  return (
    <>
      <PageHeader
        title="Record Report Delivery Preference"
        subtitle="How the patient agrees to receive laboratory and imaging reports. Nothing is sent: reports are handed over in person."
        actions={<BackLink href={back}>Back to Patient Record</BackLink>}
      />
      <PatientHeader patient={p} />

      {free.length === 0 ? (
        <Notice
          tone="info"
          title="Every kind of report is already covered by an active preference"
          className="mt-[16px]"
          actions={
            <Link href={`/report-delivery/${active[0].id}`} className={buttonVariants({ variant: "secondary" })}>
              Open Preference
            </Link>
          }
          data-delivery-on-file={active[0].id}
        >
          Revoke {active.map((r) => reportDeliveryNo(r.id)).join(" or ")} first to record a different one.
        </Notice>
      ) : (
        <form action={recordReportDeliveryConsent} data-report-delivery-form className="mt-[16px] flex flex-col gap-[16px]">
          <NoImplicitSubmit />
          <SubmissionToken />
          <input type="hidden" name="patientId" value={p.id} />
          <input type="hidden" name="version" value={REPORT_DELIVERY_CONSENT.version} />

          <Panel title="Reports" note="Which reports this preference covers">
            <fieldset>
              <legend className="sr-only">Reports covered</legend>
              <div className="grid grid-cols-1 gap-[8px] md:grid-cols-3">
                {DELIVERY_SCOPES.map((s) => {
                  const covering = active.find((a) => scopesOverlap(a.scope, s));
                  return (
                    <label key={s} className={cn(TICK_TILE, covering && TILE_OFF)} data-delivery-scope={s} data-available={covering ? "false" : "true"}>
                      <input
                        type="radio"
                        name="scope"
                        value={s}
                        required
                        disabled={!!covering}
                        defaultChecked={s === chosenScope}
                        className={TICK}
                      />
                      <span>
                        <span className="block text-body font-medium text-ink">{DELIVERY_SCOPE_LABEL[s]}</span>
                        {covering && (
                          <span className="mt-[2px] block text-caption text-ink-3">Covered by {reportDeliveryNo(covering.id)}, active.</span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </Panel>

          <Panel title="Method" note="Collect in person is the only method in use">
            <fieldset>
              <legend className="sr-only">Delivery method</legend>
              <div className="grid grid-cols-1 gap-[8px] md:grid-cols-2">
                {DELIVERY_METHODS.map((m) => {
                  const available = deliveryMethodApproved(m);
                  return (
                    <label
                      key={m}
                      className={cn(TICK_TILE, !available && TILE_OFF)}
                      data-delivery-method={m}
                      data-available={available ? "true" : "false"}
                    >
                      <input
                        type="radio"
                        name="method"
                        value={m}
                        required
                        disabled={!available}
                        defaultChecked={m === "collect_in_person"}
                        className={TICK}
                      />
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-[8px] text-body font-medium text-ink">
                          {DELIVERY_METHOD_LABEL[m]}
                          {!available && <Badge tone="neutral">{NOT_AVAILABLE_YET}</Badge>}
                        </span>
                        <span className="mt-[2px] block text-caption text-ink-3">{DELIVERY_METHOD_HINT[m]}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <div className="mt-[12px]">
              <RailList>
                <RailRow
                  label="Registered mobile"
                  value={<span className="tnum" data-registered-mobile>{p.phone || "Not on record"}</span>}
                />
              </RailList>
              <p className="mt-[4px] text-caption text-ink-3">
                Kept with the preference as it is on the patient&apos;s record today. Nothing is sent to it.
              </p>
            </div>
          </Panel>

          <Panel title="Signature" note="After the printed form was signed">
            <div className="flex flex-col gap-[18px]">
              <fieldset>
                <legend className="mb-[8px] block text-label font-medium text-ink-2">
                  Who signed
                  <span className="ml-[2px] text-critical" aria-hidden>
                    *
                  </span>
                </legend>
                <div className="grid grid-cols-1 gap-[8px] md:grid-cols-2">
                  {SIGNER_TYPES.map((t) => (
                    <label key={t} className={TICK_TILE}>
                      <input
                        type="radio"
                        name="signerType"
                        value={t}
                        required
                        defaultChecked={guardianNeeded ? t === "guardian" : t === "patient"}
                        className={TICK}
                      />
                      <span>
                        <span className="block text-body font-medium text-ink">{SIGNER_LABEL[t]}</span>
                        <span className="mt-[2px] block text-caption text-ink-3">{SIGNER_HINT[t]}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <FieldGrid>
                <Field label="Name of the person who signed" required span={6}>
                  <Input name="signerName" required maxLength={NAME_MAX} autoComplete="off" defaultValue={guardianNeeded ? "" : p.name} />
                </Field>
                <Field label="Guardian's relationship to the patient" span={6} hint="Required when a guardian signed.">
                  <Input name="guardianRelationship" maxLength={NAME_MAX} autoComplete="off" />
                </Field>
                <Field label="Why a guardian signed" span={6} hint="Required when a guardian signed.">
                  <Select name="guardianReason" defaultValue={guardianNeeded ? "minor" : ""}>
                    <option value="">Not applicable</option>
                    {GUARDIAN_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {GUARDIAN_REASON_LABEL[r]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Signed on" required span={6} hint="When the printed form was signed.">
                  <Input
                    type="datetime-local"
                    name="signedAt"
                    required
                    defaultValue={signingTimeValue(now)}
                    max={signingTimeValue(now)}
                    className="tnum"
                  />
                </Field>
              </FieldGrid>

              <div className="grid grid-cols-1 gap-[8px]">
                <label className={TICK_TILE}>
                  <input type="checkbox" name="cannotConsent" className={TICK} />
                  <span className="text-body text-ink">The patient cannot consent for themselves (unconscious, or lacks capacity). A guardian signs.</span>
                </label>
                <label className={TICK_TILE}>
                  <input type="checkbox" name="attested" required className={TICK} />
                  <span className="text-body text-ink">
                    The form was signed in my presence by the person named above.
                    <span className="ml-0.5 text-critical" aria-hidden>
                      *
                    </span>
                  </span>
                </label>
              </div>
            </div>
          </Panel>

          <Panel title="Consent wording" actions={<DraftWordingBadge text={REPORT_DELIVERY_CONSENT.text} />}>
            <p className="mb-[10px] text-caption text-ink-3">
              Version <span className="font-mono tnum">{REPORT_DELIVERY_CONSENT.version}</span>. Saved word for word with the
              preference; the printed form carries the same text.
            </p>
            <div data-report-delivery-wording className="whitespace-pre-line text-body text-ink">
              {REPORT_DELIVERY_CONSENT.text}
            </div>
          </Panel>

          <FormFooter
            action={
              <SubmitButton className="max-sm:w-full">
                <FileCheck2 size={15} strokeWidth={2} aria-hidden />
                Record Preference
              </SubmitButton>
            }
          >
            Recorded under your login as the attesting staff member. Nothing is sent by SMS, email or a portal.
          </FormFooter>
        </form>
      )}
    </>
  );
}
