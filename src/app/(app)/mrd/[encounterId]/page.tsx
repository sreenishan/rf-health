import { notFound } from "next/navigation";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input } from "@/components/ui/field";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { codeEncounter } from "@/app/actions/mrd";
import { getCodingContext, noteExcerpts, searchIcd } from "../_lib/data";
import { Code, DiagnosisTypeBadge, CaseSheetList } from "../_lib/ui";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * Coding one encounter. Search the ICD-10 master, mark one result as the
 * primary diagnosis and any number as secondaries, save once. An encounter
 * that already carries a code renders read-only: coding, like signing a
 * clinical note, happens exactly once.
 *
 * No page breadcrumb: the app header's is the one trail (#21). The rail's
 * label/value rows are the shared RailList (ui/rail-list.tsx).
 */
export default async function CodeEncounterPage({
  params,
  searchParams,
}: {
  params: Promise<{ encounterId: string }>;
  searchParams: Promise<{ q?: string }>;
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
  const { q = "" } = await searchParams;
  const results = codes ? await searchIcd(q) : [];
  const excerpts = await noteExcerpts(id);
  const alreadyCoded = ctx.codes.length > 0;

  return (
    <>
      <PageHeader
        title="ICD-10 Coding"
        subtitle={`${ctx.encounter.type.toUpperCase()} · ${ctx.encounter.department} · Encounter #${ctx.encounter.id}`}
      />

      <PatientHeader patient={ctx.patient} />

      <ReadOnlyNotice show={!codes} />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 space-y-stack xl:col-span-8">
          {alreadyCoded ? (
            <Panel title="Assigned Codes" bodyClassName="px-gutter py-[4px]">
              <ul className="divide-y divide-line">
                {ctx.codes.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px] py-[10px]">
                    <DiagnosisTypeBadge type={c.type} />
                    <Code>{c.code}</Code>
                    <span className="min-w-0 flex-1 basis-[200px] text-body text-ink">{c.title}</span>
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
            <Panel title="Search the ICD-10 Master">
              <form method="get" className="mb-[12px] flex gap-[8px]">
                <Input
                  name="q"
                  aria-label="Search the ICD-10 master by code or title"
                  defaultValue={q}
                  placeholder="Search by code (E11…) or title (diabetes, pneumonia…)"
                  className="min-w-0 flex-1"
                />
                <Button type="submit" variant="secondary">
                  Search
                </Button>
              </form>

              {results.length === 0 ? (
                <EmptyState
                  title="No matching code"
                  message="Try a shorter search: a chapter prefix like J1 or a single clinical word."
                />
              ) : (
                <form action={codeEncounter}>
                  <input type="hidden" name="encounterId" value={ctx.encounter.id} />
                  <ul className="max-h-[420px] divide-y divide-line overflow-y-auto">
                    {results.map((c) => (
                      <li key={c.id} className="flex items-center gap-[12px] py-[8px]">
                        <label className="flex items-center gap-[6px] text-[11px] text-ink-3">
                          <input
                            type="radio"
                            name="primaryCodeId"
                            value={c.id}
                            required
                            aria-label={`Primary: ${c.code} ${c.title}`}
                          />
                          Primary
                        </label>
                        <label className="flex items-center gap-[6px] text-[11px] text-ink-3">
                          <input
                            type="checkbox"
                            name="secondaryCodeIds"
                            value={c.id}
                            aria-label={`Secondary: ${c.code} ${c.title}`}
                          />
                          Secondary
                        </label>
                        <Code>{c.code}</Code>
                        <span className="min-w-0 flex-1 truncate text-label text-ink">{c.title}</span>
                        <span className="shrink-0 text-[10.5px] uppercase tracking-wide text-ink-3">
                          {c.chapter}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-[12px] flex flex-wrap items-center justify-between gap-[12px] border-t border-line pt-[12px]">
                    <p className="text-caption text-ink-3">
                      One primary is required. Coding is final. An encounter is coded once.
                    </p>
                    <SubmitButton>Save Coding</SubmitButton>
                  </div>
                </form>
              )}
            </Panel>
          )}

          {excerpts.length > 0 && (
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
          )}
        </div>

        <div className="col-span-12 min-w-0 space-y-stack xl:col-span-4">
          <Panel title="Case Sheet" bodyClassName="px-gutter py-[6px]">
            <CaseSheetList sheet={ctx.sheet} />
          </Panel>
          <Panel title="Episode" bodyClassName="px-gutter py-[6px]">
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
