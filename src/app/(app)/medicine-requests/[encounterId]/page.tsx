import Link from "next/link";
import { notFound } from "next/navigation";
import { Layers } from "lucide-react";
import { eq } from "drizzle-orm";
import { consultant, db, patient, first } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { raiseMedicineRequest } from "@/app/actions/medicine-requests";
import { requestContext, requestsForEncounter } from "@/lib/medicine-request-data";
import { NOTES_MAX, SOURCE_LABEL, URGENCIES, URGENCY_LABEL, MAX_QTY } from "@/lib/medicine-request";
import { drugLabel } from "@/lib/drug-identity";
import { listDrugs } from "@/app/(app)/pharmacy/_lib/data";
import { handoverConsultants } from "@/lib/stay-movements";
import { parseId } from "@/lib/ids";
import { STATUS_BILLED } from "@/lib/billing";
import { isClosedVisit } from "@/lib/visit-closure";
import { cn, fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { RequestStatusPill, UrgencyPill } from "@/components/medicine-request-ui";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { canAccess } from "@/lib/access";

export const dynamic = "force-dynamic";

const NOTE = "text-caption text-ink-3";

/**
 * One patient's medicine requests (hospital feedback step 4): the request
 * form (drug from the drug master, quantity, urgency, the ordering doctor,
 * notes) for a nurse or a doctor, and every request on this visit with its
 * status as Pharmacy left it: Requested, Ready, Issued (charged to the bill)
 * or Not available with the reason. Opened from the ward chart, the doctor's
 * inpatient chart, the casualty board and the Medicine Requests list.
 */
export default async function PatientMedicineRequestsPage({ params }: { params: Promise<{ encounterId: string }> }) {
  const user = await requirePageAccess();
  await ensureSeeded();
  const encounterId = parseId((await params).encounterId);
  if (!encounterId) notFound();
  const ctx = await requestContext(encounterId);
  if (!ctx) notFound();
  const pat = await db.select().from(patient).where(eq(patient.id, ctx.patientId)).then(first);
  if (!pat) notFound();

  const rows = await requestsForEncounter(encounterId);
  const open = !ctx.stayEnded && ctx.encounterStatus !== STATUS_BILLED && !isClosedVisit(ctx.encounterStatus);
  const raises = open && canAct(user.role, "raiseMedicineRequest");
  const drugs = raises ? await listDrugs() : [];
  const doctors = raises && user.role !== "doctor" ? await handoverConsultants() : [];
  if (raises && user.role !== "doctor" && !doctors.some((d) => d.id === ctx.consultantId)) {
    const own = await db
      .select({ id: consultant.id, name: consultant.name, department: consultant.department })
      .from(consultant)
      .where(eq(consultant.id, ctx.consultantId))
      .then(first);
    if (own) doctors.unshift(own);
  }
  const me =
    user.role === "doctor" && user.consultantId
      ? await db.select({ name: consultant.name }).from(consultant).where(eq(consultant.id, user.consultantId)).then(first)
      : undefined;

  const where =
    ctx.source === "ward"
      ? ctx.wardName
        ? `${ctx.wardName}${ctx.bedNumber ? ` · ${ctx.bedNumber}` : ""}`
        : "Inpatient, bed not recorded"
      : SOURCE_LABEL.casualty;
  const wardStockHref = ctx.wardId ? `/ward-stock?ward=${ctx.wardId}` : null;

  return (
    <>
      <PageHeader
        title="Medicine Requests"
        subtitle={`${where} · requests to Pharmacy on a doctor's order`}
        actions={
          <>
            <BackLink href="/medicine-requests">Back to Medicine Requests</BackLink>
            {wardStockHref && canAccess(user.role, "/ward-stock") && (
              <Link href={wardStockHref} className={buttonVariants({ variant: "secondary", size: "md" })}>
                <Layers size={14} aria-hidden />
                Ward Stock
              </Link>
            )}
          </>
        }
      />

      <PatientHeader patient={pat} />

      <ReadOnlyNotice show={!canAct(user.role, "raiseMedicineRequest")} />

      <div className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel
          className="min-w-0"
          title="Requests"
          note={rows.length ? "newest first; Pharmacy's status as it stands" : "none yet"}
          bodyClassName="p-0"
        >
          {rows.length === 0 ? (
            <EmptyState variant="line" title="No medicine has been requested for this patient on this visit." />
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((r) => (
                <li key={r.request.id} data-request-id={r.request.id} className="px-gutter py-[12px]">
                  <div className="flex flex-wrap items-start justify-between gap-[8px]">
                    <div className="min-w-0">
                      <span className="block font-medium text-ink">
                        {drugLabel(r.drug)} × <span className="tnum">{r.request.qty}</span>
                      </span>
                      <span className={cn("block", NOTE)}>
                        {r.drug.form} · ordered by {r.orderingDoctor} · raised {fmtDateTime(r.request.requestedAt)} by{" "}
                        {r.requestedByName}
                      </span>
                      {r.request.notes && <span className="mt-[2px] block text-label text-ink-2">{r.request.notes}</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-[6px]">
                      <UrgencyPill urgency={r.request.urgency} />
                      <RequestStatusPill status={r.request.status} />
                    </div>
                  </div>
                  <ol className={cn("mt-[6px] space-y-[2px]", NOTE)}>
                    {r.request.readyAt && (
                      <li className="tnum">
                        Ready {fmtDateTime(r.request.readyAt)}
                        {r.readyByName ? ` · ${r.readyByName}` : ""}
                      </li>
                    )}
                    {r.request.issuedAt && (
                      <li className="tnum">
                        Issued {fmtDateTime(r.request.issuedAt)}
                        {r.issuedByName ? ` · ${r.issuedByName}` : ""} · charged to the bill
                      </li>
                    )}
                    {r.request.notAvailableAt && (
                      <li className="tnum text-critical">
                        Not available {fmtDateTime(r.request.notAvailableAt)}: {r.request.notAvailableReason}. Nothing was
                        charged; raise a new request if it is still needed.
                      </li>
                    )}
                  </ol>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {raises && (
          <aside className="min-w-0">
            <Panel title="Request a Medicine" bodyClassName="px-gutter-sm pb-[18px] pt-[16px] sm:px-gutter">
              <form action={raiseMedicineRequest} id="medicine-request-form" className="space-y-[14px]">
                <NoImplicitSubmit />
                <SubmissionToken />
                <input type="hidden" name="encounterId" value={encounterId} />
                <FieldGrid>
                  <Field label="Medicine" required span={12} hint="From the drug master: its form and strength come with it.">
                    <Select name="drugId" required defaultValue="">
                      <option value="" disabled>
                        Choose a medicine…
                      </option>
                      {drugs.map((d) => (
                        <option key={d.id} value={d.id}>
                          {drugLabel(d)} · {d.form}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Quantity" required span={6}>
                    <Input name="qty" type="number" min={1} max={MAX_QTY} step={1} required className="tnum text-right" />
                  </Field>
                  <Field label="Urgency" required span={6}>
                    <Select name="urgency" required defaultValue="routine">
                      {[...URGENCIES].reverse().map((u) => (
                        <option key={u} value={u}>
                          {URGENCY_LABEL[u]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {user.role === "doctor" ? (
                    <Field label="Ordering doctor" span={12}>
                      <p className="text-body-sm text-ink">{me?.name ?? "Your login is not linked to a consultant"}</p>
                    </Field>
                  ) : (
                    <Field label="Ordering doctor" required span={12} hint="The doctor whose order this follows.">
                      <Select name="orderingConsultantId" required defaultValue={String(ctx.consultantId)}>
                        {doctors.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} · {d.department}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                  <Field label="Notes" span={12}>
                    <Textarea name="notes" rows={2} maxLength={NOTES_MAX} />
                  </Field>
                </FieldGrid>
                <SubmitButton className="w-full">Send to Pharmacy</SubmitButton>
                <p className="text-caption text-ink-3">
                  Pharmacy issues exactly the quantity asked, or closes the request as not available with the reason.
                  What is issued is charged to the patient&apos;s bill.
                </p>
              </form>
            </Panel>
          </aside>
        )}
      </div>
    </>
  );
}
