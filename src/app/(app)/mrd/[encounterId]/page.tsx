import { notFound } from "next/navigation";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { BackLink } from "@/components/back-link";
import { PatientHeader } from "@/components/patient-header";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input } from "@/components/ui/field";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { codeEncounter } from "@/app/actions/mrd";
import { aiOffered } from "@/lib/ai/server";
import { AiIcdForCoder } from "@/components/ai-assist";
import { getCodingContext, icdCodesByIds, noteExcerpts, searchIcd, type NoteExcerpt } from "../_lib/data";
import { DiagnosisTypeBadge, IcdCodeLine, CaseSheetList } from "../_lib/ui";
import {
  NO_SELECTION,
  carriedSelection,
  choiceList,
  knownSelection,
  selectionIds,
} from "../_lib/coding-selection";
import { CarrySelection, SelectedTray } from "../_lib/coding-picker";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/** The coding form's id: the search's carry and the Selected tray follow its ticks (mrd/_lib/coding-picker.tsx). */
const CODING_FORM = "icd-coding-form";

/**
 * A choice (Primary, Secondary) is a label as tall as its row: at least 36px, 44px on a touch screen (UI-20).
 * A ticked choice takes the selection's teal on its soft ground; the native control and the word say it too.
 */
const CHOICE =
  "flex min-h-[36px] cursor-pointer select-none items-center gap-[8px] rounded-control px-[10px] text-label font-medium text-ink-2 hover:bg-surface-3 has-[:checked]:bg-accent-soft has-[:checked]:text-accent pointer-coarse:min-h-[44px]";
const CHOICE_INPUT = "h-[16px] w-[16px] shrink-0 accent-accent";

/**
 * Coding one encounter. Search the ICD-10 master, mark one result as the
 * primary diagnosis and any number as secondaries, save once. An encounter
 * that already carries a code renders read-only: coding, like signing a
 * clinical note, happens exactly once.
 *
 * UI-20 (the picker): the clinical text it is coded from comes first, above
 * the search; each result's title wraps in full with its chapter in grey under
 * it (no chapter column); Primary and Secondary are full-height labels; the
 * ticks travel with each new search (`primary` / `secondary` in its address)
 * and come back ticked, the codes chosen that the new search did not find at
 * the top of the list; the "Selected" tray above the button lists each choice
 * in full with Remove; the button says the save is final.
 *
 * No page breadcrumb: the app header's is the one trail (#21); the way back
 * the old breadcrumb gave, to the Coding Worklist, is the heading's action
 * (BackLink). The rail's label/value rows are the shared RailList
 * (ui/rail-list.tsx).
 */
export default async function CodeEncounterPage({
  params,
  searchParams,
}: {
  params: Promise<{ encounterId: string }>;
  searchParams: Promise<{ q?: string; primary?: string | string[]; secondary?: string | string[] }>;
}) {
  const user = await requirePageAccess();
  const { encounterId } = await params;
  const id = parseId(encounterId);
  if (!id) notFound();
  const ctx = await getCodingContext(id);
  if (!ctx) notFound();

  // Coding is medical records': anyone else (the administrator, D-09) reads
  // the case with no coding form.
  const codes = canAct(user.role, "codeEncounter");
  const { q = "", ...carry } = await searchParams;
  const results = codes ? await searchIcd(q) : [];
  const excerpts = await noteExcerpts(id);
  const alreadyCoded = ctx.codes.length > 0;

  // The choices an earlier search carried in its address, if they are still codes of the master.
  const coding = codes && !alreadyCoded;
  const carried = coding ? carriedSelection(carry) : NO_SELECTION;
  const chosen = coding ? await icdCodesByIds(selectionIds(carried)) : [];
  const selection = knownSelection(
    carried,
    chosen.map((c) => c.id)
  );
  const choices = choiceList(results, chosen, selection);

  // The AI coding helper (drafts only): suggestions from the master that tick a code below; the coder saves.
  const aiCodes = coding && (await aiOffered(user.role, "icd_coding"));

  // What the coder codes from: above the search while coding (UI-20), after the codes on a coded case.
  const source = excerpts.length > 0 && <SourceNotes excerpts={excerpts} />;

  return (
    <>
      <PageHeader
        title="ICD-10 Coding"
        subtitle={
          <>
            {/* "Encounter #N" is one unit and a dot never starts a line. */}
            {ctx.encounter.type.toUpperCase()}
            {"\u00a0"}· {ctx.encounter.department}
            {"\u00a0"}· <span className="whitespace-nowrap">Encounter #{ctx.encounter.id}</span>
          </>
        }
        // Where the page breadcrumb used to be: the way back to the worklist it named.
        actions={<BackLink href="/mrd">Back to Coding Worklist</BackLink>}
      />

      <PatientHeader patient={ctx.patient} />

      <ReadOnlyNotice show={!codes} />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 space-y-stack xl:col-span-8">
          {alreadyCoded ? (
            <Panel title="Assigned Codes" bodyClassName="px-gutter py-[4px]">
              <ul className="divide-y divide-line">
                {ctx.codes.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-start gap-x-[10px] gap-y-[4px] py-[10px]">
                    <DiagnosisTypeBadge type={c.type} aligned />
                    <IcdCodeLine
                      code={c.code}
                      title={c.title}
                      chapter={c.chapter}
                      emphasis
                      className="flex-1 basis-[200px]"
                    />
                    <span className="whitespace-nowrap text-caption text-ink-3">
                      {fmtDate(c.codedAt)}
                      {c.codedBy ? ` · ${c.codedBy}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : !codes ? (
            <Panel title="Assigned Codes">
              <p className="text-body text-ink-2">
                Not coded yet. Medical records assigns the ICD-10 codes for this encounter on this
                screen.
              </p>
            </Panel>
          ) : (
            <>
              {source}
              {aiCodes && <AiIcdForCoder encounterId={ctx.encounter.id} baseHref={`/mrd/${ctx.encounter.id}`} formId={CODING_FORM} />}
              <Panel title="Search the ICD-10 Master">
                <form method="get" className="flex gap-[8px]">
                  <Input
                    name="q"
                    aria-label="Search the ICD-10 master by code or title"
                    defaultValue={q}
                    placeholder="Search by code (E11…) or title (diabetes, pneumonia…)"
                    className="min-w-0 flex-1"
                  />
                  {/* The ticks so far, so the next search brings them back (UI-20). */}
                  <CarrySelection formId={CODING_FORM} initial={selection} />
                  <Button type="submit" variant="secondary">
                    Search
                  </Button>
                </form>

                {choices.length === 0 ? (
                  <EmptyState
                    title="No matching code"
                    message="Try a shorter search: a chapter prefix like J1 or a single clinical word."
                  />
                ) : (
                  <form id={CODING_FORM} action={codeEncounter} className="mt-[12px]">
                    <input type="hidden" name="encounterId" value={ctx.encounter.id} />
                    {results.length === 0 && (
                      // Nothing found this time; the codes already chosen stay below, still ticked.
                      <EmptyState
                        variant="compact"
                        className="px-0 sm:px-0"
                        title="No matching code"
                        message="Try a shorter search: a chapter prefix like J1 or a single clinical word."
                      />
                    )}
                    <ul data-icd-choices className="max-h-[420px] divide-y divide-line overflow-y-auto">
                      {choices.map((c) => (
                        <li
                          key={c.id}
                          data-icd-choice={c.code}
                          className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-[12px] py-[4px] sm:grid-cols-[auto_auto_minmax(0,1fr)]"
                        >
                          {/* On a phone the two choices stack beside the code; from 640px each is a column. */}
                          <div className="flex flex-col gap-[2px] sm:contents">
                            <label className={CHOICE}>
                              <input
                                type="radio"
                                name="primaryCodeId"
                                value={c.id}
                                required
                                aria-label={`Primary: ${c.code} ${c.title}`}
                                defaultChecked={selection.primary === c.id}
                                className={CHOICE_INPUT}
                              />
                              Primary
                            </label>
                            <label className={CHOICE}>
                              <input
                                type="checkbox"
                                name="secondaryCodeIds"
                                value={c.id}
                                aria-label={`Secondary: ${c.code} ${c.title}`}
                                defaultChecked={selection.secondaries.includes(c.id)}
                                className={CHOICE_INPUT}
                              />
                              Secondary
                            </label>
                          </div>
                          <IcdCodeLine code={c.code} title={c.title} chapter={c.chapter} className="self-center py-[6px]" />
                        </li>
                      ))}
                    </ul>
                    <SelectedTray
                      formId={CODING_FORM}
                      initial={selection}
                      codes={choices.map((c) => ({ id: c.id, code: c.code, title: c.title, chapter: c.chapter }))}
                    />
                    <div className="mt-[12px] flex flex-wrap items-center justify-between gap-[12px] border-t border-line pt-[12px]">
                      <p className="text-caption text-ink-3">
                        One primary is required. Coding is final. An encounter is coded once.
                      </p>
                      <SubmitButton>Save Coding (Final)</SubmitButton>
                    </div>
                  </form>
                )}
              </Panel>
            </>
          )}

          {!coding && source}
        </div>

        <div className="col-span-12 min-w-0 space-y-stack xl:col-span-4">
          <Panel title="Case Sheet" bodyClassName="px-gutter py-[4px]">
            <CaseSheetList sheet={ctx.sheet} />
          </Panel>
          <Panel title="Episode" bodyClassName="px-gutter py-[4px]">
            <RailList>
              <RailRow label="Consultant" value={ctx.consultant.name} />
              <RailRow label="Department" value={ctx.encounter.department} />
              {ctx.admittedAt && <RailRow label="Admitted" value={fmtDate(ctx.admittedAt)} />}
              {ctx.dischargedAt && <RailRow label="Discharged" value={fmtDate(ctx.dischargedAt)} />}
              {ctx.stayDays > 0 && <RailRow label="Length of Stay" value={`${ctx.stayDays} days`} />}
            </RailList>
          </Panel>
        </div>
      </div>
    </>
  );
}

/** The clinical text behind the encounter, newest note first: what the codes are chosen from. */
function SourceNotes({ excerpts }: { excerpts: NoteExcerpt[] }) {
  return (
    <Panel title="What This Is Coded From" bodyClassName="px-gutter py-[4px]">
      <div className="divide-y divide-line">
        {excerpts.map((n) => (
          <article key={n.noteId} className="py-[12px]">
            <div className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px]">
              <h3 className="text-label font-semibold text-ink">{n.noteTitle}</h3>
              {n.signed ? <Badge tone="ok">Signed</Badge> : <Badge tone="warn">Unsigned Draft</Badge>}
              <span className="text-caption tnum text-ink-3">{fmtDateTime(n.createdAt)}</span>
            </div>
            {n.signed && <p className="mt-[2px] text-caption text-ink-2">{n.signedBy}</p>}
            <dl className="mt-[8px] space-y-[8px]">
              {n.fields.map((f) => (
                <div key={f.key}>
                  <dt className="microlabel">{f.label}</dt>
                  <dd
                    className={
                      f.isDiagnosis
                        ? "mt-[2px] text-body font-medium text-ink"
                        : "mt-[2px] text-label text-ink-2"
                    }
                  >
                    {f.text}
                  </dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
    </Panel>
  );
}
