import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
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
import { codeEncounter } from "@/app/actions/mrd";
import { getCodingContext, noteExcerpts, searchIcd } from "../_lib/data";
import { Code, DiagnosisTypeBadge, CaseSheetList, RailList, RailRow } from "../_lib/ui";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * Coding one encounter. Search the ICD-10 master, mark one result as the
 * primary diagnosis and any number as secondaries, save once. An encounter
 * that already carries a code renders read-only — coding, like signing a
 * clinical note, happens exactly once.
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
        breadcrumb={
          <Link href="/mrd" className="inline-flex items-center gap-1 hover:text-accent">
            <ArrowLeft size={12} />
            Coding Worklist
          </Link>
        }
        title="ICD-10 Coding"
        subtitle={`${ctx.encounter.type.toUpperCase()} · ${ctx.encounter.department} · Encounter #${ctx.encounter.id}`}
      />

      <PatientHeader patient={ctx.patient} />

      <ReadOnlyNotice show={!codes} />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 space-y-4 xl:col-span-8">
          {alreadyCoded ? (
            <Panel title="Assigned Codes">
              <ul className="space-y-2">
                {ctx.codes.map((c) => (
                  <li key={c.id} className="flex items-center gap-2.5 border-b border-line pb-2 last:border-0 last:pb-0">
                    <DiagnosisTypeBadge type={c.type} />
                    <Code>{c.code}</Code>
                    <span className="text-[12.5px] text-ink">{c.title}</span>
                    <span className="ml-auto text-[11px] text-ink-3">
                      {fmtDate(c.codedAt)}{c.codedBy ? ` · ${c.codedBy}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : !codes ? (
            <Panel title="Assigned Codes">
              <p className="text-[12.5px] leading-relaxed text-ink-2">
                Not coded yet. Medical records assigns the ICD-10 codes for this encounter on this
                screen.
              </p>
            </Panel>
          ) : (
            <Panel title="Search the ICD-10 Master">
              <form method="get" className="mb-3 flex gap-2">
                <Input
                  name="q"
                  aria-label="Search the ICD-10 master by code or title"
                  defaultValue={q}
                  placeholder="Search by code (E11…) or title (diabetes, pneumonia…)"
                  className="flex-1"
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
                  <ul className="max-h-[420px] overflow-y-auto divide-y divide-line">
                    {results.map((c) => (
                      <li key={c.id} className="flex items-center gap-3 py-2">
                        <label className="flex items-center gap-1.5 text-[11px] text-ink-3">
                          <input
                            type="radio"
                            name="primaryCodeId"
                            value={c.id}
                            required
                            aria-label={`Primary: ${c.code} ${c.title}`}
                          />
                          Primary
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] text-ink-3">
                          <input
                            type="checkbox"
                            name="secondaryCodeIds"
                            value={c.id}
                            aria-label={`Secondary: ${c.code} ${c.title}`}
                          />
                          Secondary
                        </label>
                        <Code>{c.code}</Code>
                        <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">
                          {c.title}
                        </span>
                        <span className="shrink-0 text-[10.5px] uppercase tracking-wide text-ink-3">
                          {c.chapter}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
                    <p className="text-[11px] text-ink-3">
                      One primary is required. Coding is final. An encounter is coded once.
                    </p>
                    <SubmitButton>Save Coding</SubmitButton>
                  </div>
                </form>
              )}
            </Panel>
          )}

          {excerpts.length > 0 && (
            <Panel title="What This Is Coded From">
              <div className="space-y-3">
                {excerpts.map((n) => (
                  <div key={n.noteId} className="border-b border-line pb-3 last:border-0 last:pb-0">
                    <div className="mb-1 flex items-center gap-2">
                      <span className="text-[11.5px] font-semibold text-ink">{n.noteTitle}</span>
                      {n.signed ? (
                        <Badge tone="ok">Signed</Badge>
                      ) : (
                        <Badge tone="warn">Unsigned Draft</Badge>
                      )}
                      <span className="text-[10.5px] text-ink-3">{fmtDateTime(n.createdAt)}</span>
                    </div>
                    {n.signed && <p className="mb-1 text-[11px] text-ink-2">{n.signedBy}</p>}
                    <dl className="space-y-1">
                      {n.fields.map((f) => (
                        <div key={f.key}>
                          <dt className="text-[10px] uppercase tracking-wide text-ink-3">
                            {f.label}
                          </dt>
                          <dd
                            className={
                              f.isDiagnosis
                                ? "text-[12px] font-medium text-ink"
                                : "text-[12px] text-ink-2"
                            }
                          >
                            {f.text}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
            </Panel>
          )}
        </div>

        <div className="col-span-12 space-y-4 xl:col-span-4">
          <Panel title="Case Sheet">
            <CaseSheetList sheet={ctx.sheet} />
          </Panel>
          <Panel title="Episode">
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
