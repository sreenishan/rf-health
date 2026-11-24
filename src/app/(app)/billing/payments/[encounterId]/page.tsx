import Link from "next/link";
import { notFound } from "next/navigation";
import { Receipt } from "lucide-react";
import { requirePageAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { parseId } from "@/lib/ids";
import { billNo, getBillSummary, getBillingContext, STATUS_BILLED } from "@/lib/billing";
import { visitPayments } from "@/lib/payments-data";
import { isClosedVisit } from "@/lib/visit-closure";
import { auditEntries } from "@/lib/audit";
import { inr } from "@/lib/money";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { BackLink } from "@/components/back-link";
import { PatientHeader } from "@/components/patient-header";
import { AuditTrail } from "@/components/audit-trail";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/ui/panel";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { HeldName } from "@/components/nowrap-units";
import { DiscountsPanel, PaymentsPanel } from "../../_lib/payments-ui";

export const dynamic = "force-dynamic";

/**
 * One visit's payments (billing payments, owner approval 24 Nov 2026): the
 * page the front desk takes a deposit or a payment on, and the billing desk
 * too (it also has the same Payments panel on the visit's billing page,
 * /billing/<id>). The balance and how it is reached, the receipts with
 * their slips, the refunds with their vouchers, and, for billing, the
 * discounts. The charges themselves are posted on the billing page, which
 * the front desk does not open.
 */
export default async function VisitPaymentsPage({ params }: { params: Promise<{ encounterId: string }> }) {
  const me = await requirePageAccess();
  const encounterId = parseId((await params).encounterId);
  if (!encounterId) notFound();
  const ctx = await getBillingContext(encounterId);
  if (!ctx) notFound();
  const { encounter: enc, patient, consultant, payer, admission } = ctx;
  const [summary, money, history] = await Promise.all([
    getBillSummary(encounterId),
    visitPayments(encounterId),
    auditEntries({ entity: "bill", entityId: encounterId }),
  ]);
  const billed = enc.status === STATUS_BILLED;
  const number = billed ? await billNo(encounterId) : null;
  const closed = isClosedVisit(enc.status);
  const back = `/billing/payments/${encounterId}`;
  const opensBill = canAccess(me.role, `/billing/${encounterId}`);

  return (
    <>
      <PageHeader
        title="Visit Payments"
        subtitle={
          <>
            {enc.type.toUpperCase()}
            {" "}· {enc.department}
            {" "}· <HeldName name={consultant.name} />
            {" "}· <span className="whitespace-nowrap">Encounter #{enc.id}</span>
            {number && (
              <>
                {" "}· <span className="whitespace-nowrap">Bill {number}</span>
              </>
            )}
          </>
        }
        actions={
          <>
            <BackLink href="/billing/payments">Back to Payments</BackLink>
            {opensBill && (
              <Link href={`/billing/${encounterId}`} className={buttonVariants({ variant: "secondary" })}>
                <Receipt size={14} strokeWidth={2} aria-hidden />
                Open Bill
              </Link>
            )}
          </>
        }
      />
      <PatientHeader patient={patient} right={<StatusBadge status={enc.status} />} />

      <div className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-stack">
          <PaymentsPanel
            encounterId={encounterId}
            status={enc.status}
            closed={closed}
            role={me.role}
            back={back}
            summary={summary}
            receipts={money.receipts}
            refunds={money.refunds}
          />
          <DiscountsPanel
            encounterId={encounterId}
            status={enc.status}
            closed={closed}
            role={me.role}
            back={back}
            summary={summary}
            discounts={money.discounts}
            requests={money.requests}
          />
        </div>
        <aside className="flex min-w-0 flex-col gap-stack">
          <Panel title={billed ? "Final Bill" : "Bill So Far"} bodyClassName="px-gutter py-[4px]">
            <RailList>
              <RailRow label="Gross charges" value={inr(summary.gross + summary.discounts)} />
              <RailRow label={`Covered by ${payer.name}`} value={inr(summary.payerTotal)} />
              <RailRow label="Patient share" value={inr(summary.patientTotal + summary.discounts)} />
              {billed ? (
                <RailRow label="Bill date" value={fmtDate(summary.billDate)} />
              ) : (
                <RailRow label="Status" value="Charges may still be added" tone="muted" />
              )}
            </RailList>
          </Panel>
          <Panel title={admission ? "Admission" : "Visit"} bodyClassName="px-gutter py-[4px]">
            <RailList>
              {admission ? (
                <>
                  <RailRow label="Admitted" value={fmtDateTime(admission.admittedAt)} />
                  <RailRow label="Discharged" value={fmtDateTime(admission.dischargedAt)} />
                  {admission.advanceAmount > 0 && <RailRow label="Advance at admission" value={inr(admission.advanceAmount)} />}
                </>
              ) : (
                <RailRow label="Visit date" value={fmtDateTime(enc.startedAt)} />
              )}
              <RailRow label="Payer" value={payer.name} />
            </RailList>
          </Panel>
        </aside>
      </div>

      {history.length > 0 && (
        <div className="mt-stack">
          <Panel title="Bill History" bodyClassName="p-0">
            <AuditTrail entries={history} showEntity={false} empty="No changes to this bill." />
          </Panel>
        </div>
      )}
    </>
  );
}
