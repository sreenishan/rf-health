import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { unsignedNotesList } from "@/lib/nmc-data";
import { confirmRoundNote } from "@/app/actions/clinical";
import { fmtDateTime } from "@/lib/utils";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { EmptyState } from "@/components/ui/empty-state";
import { BackLink } from "@/components/back-link";

export const dynamic = "force-dynamic";

export default async function NmcNotesPage() {
  const user = await requirePageAccess();
  const notes = await unsignedNotesList(100);
  const canConfirm = canAct(user.role, "confirmRoundNote");

  return (
    <>
      <PageHeader
        title="Unsigned Notes"
        subtitle="Ward round notes entered by nurses awaiting doctor confirmation"
        actions={<BackLink href="/nmc">NMC Compliance</BackLink>}
      />

      <Panel bodyClassName="p-0">
        {notes.length === 0 ? (
          <EmptyState
            icon={<CheckCircle2 size={32} />}
            title="All notes signed"
            message="No ward round notes are awaiting confirmation."
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH>Entered</TH>
                <TH>Entered by</TH>
                <TH>Chart</TH>
                {canConfirm && <TH>Action</TH>}
              </TR>
            </THead>
            <TBody>
              {notes.map((n) => (
                <TR key={n.noteId}>
                  <TD>
                    <span className="font-medium text-ink">{n.patientName}</span>
                    <span className="ml-[6px] text-caption text-ink-3 tnum">{n.uhid}</span>
                  </TD>
                  <TD className="tnum text-ink-2">{fmtDateTime(n.createdAt)}</TD>
                  <TD className="text-ink-2">{n.enteredByName ?? "—"}</TD>
                  <TD>
                    {n.admissionId ? (
                      <Link
                        href={`/doctor/inpatients/${n.admissionId}?notes=round`}
                        className="text-accent hover:underline text-label font-medium"
                      >
                        View chart
                      </Link>
                    ) : (
                      <Link
                        href={`/doctor/consult/${n.encounterId}`}
                        className="text-accent hover:underline text-label font-medium"
                      >
                        View consult
                      </Link>
                    )}
                  </TD>
                  {canConfirm && (
                    <TD>
                      <form action={confirmRoundNote}>
                        <SubmissionToken />
                        <input type="hidden" name="noteId" value={n.noteId} />
                        <input type="hidden" name="returnTo" value="/nmc/notes" />
                        <SubmitButton size="sm" variant="secondary">
                          Confirm Note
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

      {notes.length > 0 && (
        <p className="mt-[12px] text-caption text-ink-3">
          Confirming a note signs it in your name. It cannot be undone.
          {notes.length === 100 && " Showing the 100 most recent — older notes may also be awaiting confirmation."}
        </p>
      )}
    </>
  );
}
