import { asc, desc, eq, inArray } from "drizzle-orm";
import { NotebookPen } from "lucide-react";
import { appUser, clinicalNote, consultant, db, nursingNote, type ClinicalNote, type NursingNote } from "@/lib/db";
import { confirmRoundNote } from "@/app/actions/clinical";
import { DISCHARGE_TEMPLATE_KEY, noteMode } from "@/app/(app)/doctor/_lib/notes";
import { NoteReadBands, PadEmpty } from "@/app/(app)/doctor/_lib/clinical-ui";
import { type ClinicalTemplate } from "@/lib/templates";
import { noteTemplateOf, storedTemplates } from "@/lib/template-versions";
import { signedByText, signerOf, signersById } from "@/lib/signers";
import { recordedByText, recorderName } from "@/lib/recorded-by";
import { fmtDateTime } from "@/lib/utils";
import { enteredOnBehalfText, roundNoteState, type WardNotesFilter } from "@/lib/ward-notes";
import { TemplateView } from "@/components/template-view";
import { NoteAddenda } from "@/components/note-addenda";
import { SubmissionToken } from "@/components/submission-token";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { SegmentedNav } from "@/components/ui/segmented-nav";

export { wardNotesFilter, type WardNotesFilter } from "@/lib/ward-notes";

type Entry =
  | { kind: "round"; at: Date; note: ClinicalNote; template: ClinicalTemplate }
  | { kind: "nursing"; at: Date; note: NursingNote };

/**
 * One time-ordered list, newest first, of a stay's ward round notes and its
 * nursing notes (hospital feedback round 1, 1.4), shared by the doctor's
 * inpatient chart and the nurse's ward chart, with an All / Ward round /
 * Nursing filter. A round note reads in the template it was written with,
 * with who signed it, or, for one a nurse entered, "Entered by <nurse>, on
 * behalf of <consultant>" and whether a doctor has confirmed it; a doctor is
 * offered Confirm Note on one awaiting confirmation (`canConfirm`). A signed
 * note keeps its addenda beneath it. A nursing note shows its shift, time,
 * text and who recorded it.
 *
 * Test hooks: the panel "Ward Round and Nursing Notes" (`#ward-notes`); each
 * entry an `li[data-note-kind="round" | "nursing"]` with `data-note-id`; a
 * round note's heading is an h3 "Ward Round Note" and its state is
 * `[data-round-state="signed" | "draft" | "awaiting" | "confirmed"]`; the filter is the
 * navigation "Filter notes".
 */
export async function WardNotes({
  encounterId,
  admissionId,
  chartPath,
  template,
  filter,
  canConfirm,
  emptyAction,
}: {
  encounterId: number;
  admissionId: number;
  /** The chart this list is on (the filter links and the forms come back here). */
  chartPath: string;
  /** The stay's note template: a note whose own template is gone reads in it. */
  template: ClinicalTemplate;
  filter: WardNotesFilter;
  /** A doctor: Confirm Note on a note a nurse entered. */
  canConfirm: boolean;
  /** Under the empty list (e.g. a link to the note form). */
  emptyAction?: React.ReactNode;
}) {
  const [notes, nursing] = await Promise.all([
    db.select().from(clinicalNote).where(eq(clinicalNote.encounterId, encounterId)).orderBy(asc(clinicalNote.createdAt)),
    db.select().from(nursingNote).where(eq(nursingNote.admissionId, admissionId)).orderBy(desc(nursingNote.recordedAt)),
  ]);
  // Each note reads in the definition it was signed (or entered) in, 0019; older notes in the current template.
  const stored = await storedTemplates(notes);
  const rounds: Entry[] = notes.flatMap((n) => {
    if (n.templateKey === DISCHARGE_TEMPLATE_KEY) return [];
    const t = noteTemplateOf(n, stored, template);
    return noteMode(t, n.payload) === "round" ? [{ kind: "round" as const, at: n.createdAt, note: n, template: t }] : [];
  });
  const nursed: Entry[] = nursing.map((n) => ({ kind: "nursing" as const, at: n.recordedAt, note: n }));
  const shown = [...(filter === "nursing" ? [] : rounds), ...(filter === "round" ? [] : nursed)].sort(
    (a, b) => b.at.getTime() - a.at.getTime() || b.note.id - a.note.id
  );

  // Every name the list prints, read once.
  const roundNotes = rounds.map((e) => e.note as ClinicalNote);
  const userIds = [
    ...roundNotes.flatMap((n) => [n.enteredBy, n.confirmedBy]),
    ...nursing.map((n) => n.recordedBy),
  ].filter((id): id is number => typeof id === "number");
  const consultantIds = roundNotes.flatMap((n) => (n.onBehalfOf ? [n.onBehalfOf] : []));
  const [signers, users, consultants] = await Promise.all([
    signersById(roundNotes.map((n) => n.authoredBy)),
    userIds.length
      ? db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, [...new Set(userIds)]))
      : Promise.resolve([]),
    consultantIds.length
      ? db.select({ id: consultant.id, name: consultant.name }).from(consultant).where(inArray(consultant.id, [...new Set(consultantIds)]))
      : Promise.resolve([]),
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const consultantName = new Map(consultants.map((c) => [c.id, c.name]));
  const awaiting = roundNotes.filter((n) => roundNoteState(n) === "awaiting").length;

  const link = (f: WardNotesFilter) => `${chartPath}${f === "all" ? "" : `?notes=${f}`}#ward-notes`;

  return (
    <div id="ward-notes" className="scroll-mt-[80px]">
      <Panel
        title="Ward Round and Nursing Notes"
        note={
          <span className="tnum">
            {rounds.length} ward round · {nursing.length} nursing
            {awaiting > 0 ? ` · ${awaiting} awaiting confirmation` : ""}
          </span>
        }
        bodyClassName="p-0"
      >
        <div className="border-b border-line px-gutter-sm py-[10px] sm:px-gutter">
          <SegmentedNav
            label="Filter notes"
            items={[
              { href: link("all"), label: `All (${rounds.length + nursing.length})`, current: filter === "all" },
              { href: link("round"), label: `Ward round (${rounds.length})`, current: filter === "round" },
              { href: link("nursing"), label: `Nursing (${nursing.length})`, current: filter === "nursing" },
            ]}
          />
        </div>
        {shown.length === 0 ? (
          <>
            <PadEmpty>
              {filter === "round"
                ? "No ward round notes on this stay yet."
                : filter === "nursing"
                  ? "No nursing notes on this stay yet."
                  : "No ward round or nursing notes on this stay yet."}
            </PadEmpty>
            {emptyAction && <div className="px-gutter pb-[14px]">{emptyAction}</div>}
          </>
        ) : (
          <ol className="divide-y divide-line">
            {shown.map((e) =>
              e.kind === "round" ? (
                <RoundEntry
                  key={`round-${e.note.id}`}
                  note={e.note}
                  template={e.template}
                  chartPath={chartPath}
                  confirmReturnTo={filter === "all" ? chartPath : `${chartPath}?notes=${filter}`}
                  canConfirm={canConfirm}
                  signed={signedByText(signerOf(signers, e.note.authoredBy))}
                  nurse={e.note.enteredBy ? (userName.get(e.note.enteredBy) ?? null) : null}
                  onBehalf={e.note.onBehalfOf ? (consultantName.get(e.note.onBehalfOf) ?? null) : null}
                  confirmedBy={e.note.confirmedBy ? (userName.get(e.note.confirmedBy) ?? null) : null}
                />
              ) : (
                <li key={`nursing-${e.note.id}`} data-note-kind="nursing" data-note-id={e.note.id} className="px-gutter py-[12px]">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-[12px] gap-y-[4px]">
                    <span className="flex items-center gap-[8px]">
                      <NotebookPen size={13} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
                      <span className="text-label font-semibold text-ink">Nursing Note</span>
                      <span className="microlabel">{e.note.shift}</span>
                    </span>
                    <time dateTime={e.note.recordedAt.toISOString()} className="text-caption tnum text-ink-3">
                      {fmtDateTime(e.note.recordedAt)}
                    </time>
                  </div>
                  <p className="mt-[4px] whitespace-pre-wrap break-words text-label text-ink">{e.note.note}</p>
                  <p className="mt-[4px] text-caption text-ink-3">{recordedByText(recorderName(userName, e.note.recordedBy))}</p>
                </li>
              )
            )}
          </ol>
        )}
      </Panel>
    </div>
  );
}

function RoundEntry({
  note,
  template,
  chartPath,
  confirmReturnTo,
  canConfirm,
  signed,
  nurse,
  onBehalf,
  confirmedBy,
}: {
  note: ClinicalNote;
  template: ClinicalTemplate;
  chartPath: string;
  /** Where Confirm Note comes back to: the chart with the list's current filter (`?notes=`). */
  confirmReturnTo: string;
  canConfirm: boolean;
  signed: string;
  nurse: string | null;
  onBehalf: string | null;
  confirmedBy: string | null;
}) {
  const state = roundNoteState(note);
  return (
    <li data-note-kind="round" data-note-id={note.id}>
      <article>
        <header className="flex flex-wrap items-baseline justify-between gap-x-[12px] gap-y-[6px] px-gutter py-[12px]">
          <div className="min-w-0">
            <h3 className="text-card-title font-semibold text-ink">Ward Round Note</h3>
            <p className="mt-[2px] text-caption text-ink-2" data-round-state={state}>
              {state === "signed"
                ? signed
                : state === "draft"
                  ? "Unsigned draft"
                  : enteredOnBehalfText({ nurse, consultant: onBehalf, confirmedBy, confirmedAt: note.confirmedAt })}
            </p>
          </div>
          <span className="flex items-center gap-[8px] text-caption tnum text-ink-3">
            {fmtDateTime(note.createdAt)}
            {state === "awaiting" || state === "draft" ? (
              <Badge tone="warn" dot>
                {state === "draft" ? "Draft" : "Awaiting confirmation"}
              </Badge>
            ) : (
              <Badge tone="ok" dot>
                {state === "confirmed" ? "Confirmed" : "Signed"}
              </Badge>
            )}
          </span>
        </header>
        <NoteReadBands>
          <TemplateView template={template} payload={note.payload} mode="round" dense />
        </NoteReadBands>
        {state === "awaiting" && canConfirm && (
          // Hidden fields only: one click confirms, once (a one-time token; the action's guarded update).
          <form action={confirmRoundNote} className="flex flex-wrap items-center justify-between gap-[10px] border-t border-line px-gutter py-[10px]">
            <SubmissionToken />
            <input type="hidden" name="noteId" value={note.id} />
            <input type="hidden" name="returnTo" value={confirmReturnTo} />
            <p className="text-caption text-ink-3">Confirming signs this note in your name. It cannot be undone.</p>
            <SubmitButton size="sm">Confirm Note</SubmitButton>
          </form>
        )}
        {note.signed && <NoteAddenda noteId={note.id} returnTo={chartPath} />}
      </article>
    </li>
  );
}
