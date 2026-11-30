import { desc, eq } from "drizzle-orm";
import { FilePen } from "lucide-react";
import { db, appUser, noteAddendum } from "@/lib/db";
import { addNoteAddendum } from "@/app/actions/clinical";
import { getCurrentUser } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { fmtDateTime } from "@/lib/utils";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Textarea } from "@/components/ui/field";

/**
 * The addenda beneath a signed note, oldest first, each signed and timed, and
 * for doctors a form to add another. The note above is never edited.
 */
export async function NoteAddenda({ noteId, returnTo }: { noteId: number; returnTo: string }) {
  const rows = await db
      .select({ id: noteAddendum.id, text: noteAddendum.text, createdAt: noteAddendum.createdAt, author: appUser.name })
      .from(noteAddendum)
      .leftJoin(appUser, eq(appUser.id, noteAddendum.authoredBy))
      .where(eq(noteAddendum.noteId, noteId))
      .orderBy(desc(noteAddendum.createdAt), desc(noteAddendum.id));
  const me = await getCurrentUser();
  // A doctor's alone (the administrator reads them, D-09).
  const canAdd = canAct(me?.role, "addNoteAddendum");
  if (rows.length === 0 && !canAdd) return null;

  return (
    <div className="border-t border-line bg-surface-3 px-[20px] py-[12px]">
      {rows.map((a) => (
        <div key={a.id} className="mb-[10px] rounded-[8px] border border-done-border bg-white px-[12px] py-[10px]">
          <p className="flex items-center gap-[6px] text-[11.5px] font-semibold uppercase tracking-[0.06em] text-done">
            <FilePen size={13} strokeWidth={2} />
            Addendum
          </p>
          <p className="mt-[4px] whitespace-pre-wrap text-[13px] leading-[19px] text-ink">{a.text}</p>
          <p className="mt-[4px] text-[12px] text-ink-3">
            Signed by {a.author ?? "unknown"} · {fmtDateTime(a.createdAt)}
          </p>
        </div>
      ))}
      {canAdd && (
        <details className="group">
          <summary className="inline-flex cursor-pointer list-none items-center gap-[6px] rounded-[6px] text-[13px] font-medium text-accent hover:underline">
            <FilePen size={14} strokeWidth={2} />
            Add addendum
          </summary>
          <form action={addNoteAddendum} className="mt-[10px]">
            <SubmissionToken />
            <input type="hidden" name="noteId" value={noteId} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <label className="block">
              <span className="sr-only">Addendum text</span>
              <Textarea
                name="text"
                required
                minLength={10}
                rows={3}
                placeholder="What is being corrected or added, and why. The original note is kept as signed."
              />
            </label>
            <div className="mt-[8px] flex justify-end">
              <SubmitButton size="sm" variant="outline">
                Sign Addendum
              </SubmitButton>
            </div>
          </form>
        </details>
      )}
    </div>
  );
}
