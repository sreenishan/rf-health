import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { prescriptionExceptionsList } from "@/lib/nmc-data";
import { claimPrescription } from "@/app/actions/nmc";
import { fmtDateTime } from "@/lib/utils";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { EmptyState } from "@/components/ui/empty-state";
import { BackLink } from "@/components/back-link";

export const dynamic = "force-dynamic";

export default async function NmcPrescriptionsPage() {
  const user = await requirePageAccess();
  const rows = await prescriptionExceptionsList(100);
  const canClaim = canAct(user.role, "addPrescription");

  return (
    <>
      <PageHeader
        title="Prescription Exceptions"
        subtitle="Prescriptions without a recorded prescriber — doctors can claim authorship"
        actions={<BackLink href="/nmc">NMC Compliance</BackLink>}
      />

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<CheckCircle2 size={32} />}
            title="No exceptions"
            message="All prescriptions have a recorded prescriber."
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH>Drug</TH>
                <TH>Ordered</TH>
                <TH>Visit</TH>
                {canClaim && <TH>Action</TH>}
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.prescriptionId}>
                  <TD>
                    <span className="font-medium text-ink">{r.patientName}</span>
                    <span className="ml-[6px] text-caption text-ink-3 tnum">{r.uhid}</span>
                  </TD>
                  <TD className="text-ink">{r.drugName}</TD>
                  <TD className="tnum text-ink-2">{fmtDateTime(r.orderedAt)}</TD>
                  <TD>
                    <Link
                      href={`/doctor/consult/${r.encounterId}`}
                      className="text-accent hover:underline text-label font-medium"
                    >
                      View visit
                    </Link>
                  </TD>
                  {canClaim && (
                    <TD>
                      <form action={claimPrescription}>
                        <SubmissionToken />
                        <input type="hidden" name="prescriptionId" value={r.prescriptionId} />
                        <SubmitButton size="sm" variant="secondary">
                          Claim
                        </SubmitButton>
                      </form>
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Panel>

      {rows.length > 0 && (
        <p className="mt-[12px] text-caption text-ink-3">
          Claiming a prescription records you as the prescriber. These are typically pre-migration records or prescriptions raised without an active session.
          {rows.length === 100 && " Showing the 100 most recent."}
        </p>
      )}
    </>
  );
}
