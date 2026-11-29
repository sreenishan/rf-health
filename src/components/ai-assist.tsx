"use client";

import * as React from "react";
import { Check, Copy, Loader2, Plus, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { AI_DRAFT_NOTICE } from "@/lib/ai/features";
import { codingHrefWith, type IcdSuggestion } from "@/lib/ai/icd";
import { LAB_LANGUAGES, type DischargeDraft, type DischargeDraftKey, type TriageSuggestion } from "@/lib/ai/prompts";
import type { ChecklistItem } from "@/lib/ai/claim";
import {
  aiDraftDischargeSummary,
  aiExplainInteractions,
  aiExplainLabReport,
  aiReviewClaimPack,
  aiSuggestIcdCodes,
  aiSuggestTriage,
  aiTidyNote,
  recordAiOutcome,
} from "@/app/actions/ai";

/**
 * The AI assistants' entry points on existing screens (AI assistants lane).
 * Each is shown only when the server says the assistant is on for this role
 * (aiOffered in @/lib/ai/server), and each suggestion is a DRAFT: it goes
 * into the screen's own form only on the clinician's click (Insert, Use,
 * Replace), and is saved only by that form's own button. Nothing here writes
 * to the record. Accepting or discarding a suggestion is logged against it
 * (recordAiOutcome), once.
 *
 * Every button is type="button": none of them submits the form it sits in.
 */

type Failure = { ok: false; message: string };

/** Calls an assistant with a FormData; keeps its pending state and its answer or failure. */
function useAssistant<T extends { ok: boolean }>(call: (fd: FormData) => Promise<T>) {
  const [pending, start] = React.useTransition();
  const [result, setResult] = React.useState<T | Failure | null>(null);
  const run = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    start(async () => {
      try {
        setResult(await call(fd));
      } catch {
        setResult({ ok: false, message: "AI assistance is unavailable right now. Carry on without it." });
      }
    });
  };
  return { pending, result, run, clear: () => setResult(null) };
}

/** Logs what the clinician did with a suggestion, once per suggestion. */
function useOutcome() {
  const done = React.useRef(new Set<number>());
  return (suggestionId: number, outcome: "accepted" | "rejected") => {
    if (done.current.has(suggestionId)) return;
    done.current.add(suggestionId);
    const fd = new FormData();
    fd.set("suggestionId", String(suggestionId));
    fd.set("outcome", outcome);
    void recordAiOutcome(fd).catch(() => undefined);
  };
}

function Shell({ title, note, children, className }: { title: string; note?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section data-ai-assist className={cn("border-b border-line bg-surface-3 px-gutter py-[14px]", className)}>
      <p className="microlabel flex items-center gap-[6px]">
        <Sparkles size={12} aria-hidden className="text-accent" />
        {title}
      </p>
      {note && <p className="mt-[2px] text-caption text-ink-3">{note}</p>}
      <div className="mt-[10px]">{children}</div>
    </section>
  );
}

function AskButton({ pending, onClick, children }: { pending: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onClick} aria-busy={pending}>
      {pending ? <Loader2 size={13} className="motion-safe:animate-spin" /> : <Sparkles size={13} />}
      {pending ? "Asking…" : children}
    </Button>
  );
}

function Unavailable({ message }: { message: string }) {
  return (
    <p role="alert" className="mt-[10px] rounded-control border border-warn-border bg-warn-soft px-[12px] py-[8px] text-label text-ink-2">
      {message}
    </p>
  );
}

function DraftNotice({ online }: { online: boolean }) {
  return (
    <p className="mt-[8px] text-caption text-ink-3">
      {AI_DRAFT_NOTICE} {online ? "Sent de-identified to the online model." : "Answered by the hospital's own model."}
    </p>
  );
}

/** The named field of the form this element sits in. */
function fieldIn(root: HTMLElement | null, name: string): HTMLTextAreaElement | HTMLInputElement | null {
  const el = root?.closest("form")?.elements.namedItem(name);
  return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el : null;
}

/** Puts text into a field the way typing would: appended to what is there, never replacing it, unless `replace`. */
function putInto(el: HTMLTextAreaElement | HTMLInputElement, text: string, replace = false): "added" | "present" {
  const current = el.value.replace(/\s+$/, "");
  if (!replace && current.includes(text.trim())) return "present";
  el.value = replace || !current ? text.trim() : `${current}\n${text.trim()}`;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return "added";
}

/* ── a. Discharge summary draft ─────────────────────────────────────────── */

const SECTION_LABEL: Record<DischargeDraftKey, string> = {
  finalDiagnosis: "Final Diagnosis",
  courseInHospital: "Course in Hospital",
  treatmentGiven: "Treatment Given",
  procedures: "Procedures / Surgery",
  investigationsSummary: "Investigations Summary",
  conditionAtDischarge: "Condition at Discharge",
  advice: "Advice",
  diet: "Diet",
  redFlags: "Return Immediately If",
};

/** Inside the discharge summary's draft form: a draft from the chart, section by section, each inserted on a click. */
export function AiDischargeDraft({ admissionId }: { admissionId: number }) {
  const root = React.useRef<HTMLDivElement>(null);
  const { pending, result, run, clear } = useAssistant(aiDraftDischargeSummary);
  const outcome = useOutcome();
  const [inserted, setInserted] = React.useState<Set<string>>(() => new Set());
  const [status, setStatus] = React.useState("");

  const insert = (key: DischargeDraftKey, text: string, suggestionId: number) => {
    const el = fieldIn(root.current, `f_${key}`);
    if (!el) return;
    const r = putInto(el, text);
    setInserted((s) => new Set(s).add(key));
    setStatus(r === "present" ? `Already in ${SECTION_LABEL[key]}.` : `Added to ${SECTION_LABEL[key]}. Edit it there, then Save Draft.`);
    outcome(suggestionId, "accepted");
  };

  return (
    <div ref={root}>
      <Shell title="AI Draft" note="Drafts each section from this stay's notes, released results and medicines. Nothing goes into the summary unless you insert it.">
        <AskButton
          pending={pending}
          onClick={() => {
            setInserted(new Set());
            run({ admissionId: String(admissionId) });
          }}
        >
          {result?.ok ? "Draft Again" : "Draft with AI"}
        </AskButton>
        {result && !result.ok && <Unavailable message={result.message} />}
        {result?.ok && "sections" in result && (
          <>
            <ul className="mt-[10px] divide-y divide-line overflow-clip rounded-control border border-line bg-surface shadow-card">
              {(Object.entries(result.sections as DischargeDraft) as [DischargeDraftKey, string][]).map(([key, text]) => (
                <li key={key} className="flex flex-wrap items-start justify-between gap-x-[12px] gap-y-[6px] px-[12px] py-[10px]">
                  <div className="min-w-0 flex-1">
                    <p className="text-caption font-semibold text-ink-2">{SECTION_LABEL[key]}</p>
                    <p className="mt-[2px] whitespace-pre-wrap text-label text-ink">{text}</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={inserted.has(key) ? "ghost" : "outline"}
                    aria-label={`Insert into ${SECTION_LABEL[key]}`}
                    onClick={() => insert(key, text, result.suggestionId)}
                  >
                    {inserted.has(key) ? <Check size={13} /> : <Plus size={13} />}
                    {inserted.has(key) ? "Inserted" : "Insert"}
                  </Button>
                </li>
              ))}
            </ul>
            <div className="mt-[8px] flex flex-wrap items-center gap-[8px]">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (inserted.size === 0) outcome(result.suggestionId, "rejected");
                  clear();
                }}
              >
                <X size={13} />
                Close Draft
              </Button>
            </div>
            <DraftNotice online={result.online} />
          </>
        )}
        <p role="status" aria-live="polite" className="sr-only">
          {status}
        </p>
      </Shell>
    </div>
  );
}

/* ── b. ICD-10 coding helper ────────────────────────────────────────────── */

/**
 * The coder's helper (MRD coding screen): suggestions from the hospital's own
 * master, each opening the coding form with that code ticked (Use as Primary,
 * Add as Secondary); the coder still saves the coding.
 */
export function AiIcdForCoder({ encounterId, baseHref, formId }: { encounterId: number; baseHref: string; formId: string }) {
  const { pending, result, run } = useAssistant(aiSuggestIcdCodes);
  const outcome = useOutcome();
  const current = () => {
    const form = document.getElementById(formId);
    if (form instanceof HTMLFormElement) {
      const p = form.querySelector<HTMLInputElement>('input[name="primaryCodeId"]:checked');
      const s = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="secondaryCodeIds"]:checked'), (i) => Number(i.value));
      return { primary: p ? Number(p.value) : null, secondaries: s };
    }
    const qs = new URLSearchParams(window.location.search);
    return { primary: Number(qs.get("primary")) || null, secondaries: qs.getAll("secondary").map(Number).filter(Boolean) };
  };
  const go = (c: IcdSuggestion, as: "primary" | "secondary", suggestionId: number) => {
    outcome(suggestionId, "accepted");
    window.location.assign(codingHrefWith(baseHref, current(), { id: c.id, as }));
  };
  return (
    <Shell
      title="AI Code Suggestions"
      note="Suggests codes for the diagnosis on this record, only from the hospital's ICD-10 master. Using one ticks it below; you still save the coding."
      className="rounded-card border shadow-card"
    >
      <AskButton pending={pending} onClick={() => run({ encounterId: String(encounterId) })}>
        Suggest Codes
      </AskButton>
      {result && !result.ok && <Unavailable message={result.message} />}
      {result?.ok && "codes" in result && (
        <>
          {result.codes.length === 0 ? (
            <p className="mt-[10px] text-label text-ink-2">No code from the master fits. Search the master by hand.</p>
          ) : (
            <ul className="mt-[10px] divide-y divide-line overflow-clip rounded-control border border-line bg-surface">
              {result.codes.map((c) => (
                <li key={c.id} data-ai-icd={c.code} className="flex flex-wrap items-start justify-between gap-x-[12px] gap-y-[6px] px-[12px] py-[10px]">
                  <div className="min-w-0 flex-1">
                    <p className="text-label text-ink">
                      <span className="font-mono font-semibold">{c.code}</span> {c.title}
                    </p>
                    {c.reason && <p className="mt-[2px] text-caption text-ink-3">{c.reason}</p>}
                  </div>
                  <div className="flex flex-wrap gap-[6px]">
                    <Button type="button" size="sm" variant={c.type === "primary" ? "outline" : "secondary"} onClick={() => go(c, "primary", result.suggestionId)}>
                      Use as Primary
                    </Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => go(c, "secondary", result.suggestionId)}>
                      Add as Secondary
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {result.rejected.length > 0 && (
            <p className="mt-[6px] text-caption text-ink-3">Not offered (not in the hospital&rsquo;s master): {result.rejected.join(", ")}.</p>
          )}
          <DraftNotice online={result.online} />
        </>
      )}
    </Shell>
  );
}

/** The doctor's helper (discharge summary draft form): codes for the Final Diagnosis being written, each added to it on a click. */
export function AiIcdForDiagnosis({ encounterId, field = "f_finalDiagnosis" }: { encounterId: number; field?: string }) {
  const root = React.useRef<HTMLDivElement>(null);
  const { pending, result, run } = useAssistant(aiSuggestIcdCodes);
  const outcome = useOutcome();
  const [added, setAdded] = React.useState<Set<number>>(() => new Set());
  return (
    <div ref={root}>
      <Shell title="AI ICD-10 Codes" note="Codes from the hospital's ICD-10 master for the Final Diagnosis as written above. Add puts the code beside it; medical records still codes the stay.">
        <AskButton pending={pending} onClick={() => run({ encounterId: String(encounterId), text: fieldIn(root.current, field)?.value ?? "" })}>
          Suggest Codes
        </AskButton>
        {result && !result.ok && <Unavailable message={result.message} />}
        {result?.ok && "codes" in result && (
          <>
            {result.codes.length === 0 ? (
              <p className="mt-[10px] text-label text-ink-2">No code from the master fits.</p>
            ) : (
              <ul className="mt-[10px] divide-y divide-line overflow-clip rounded-control border border-line bg-surface">
                {result.codes.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-start justify-between gap-[8px] px-[12px] py-[8px]">
                    <p className="min-w-0 flex-1 text-label text-ink">
                      <span className="font-mono font-semibold">{c.code}</span> {c.title}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant={added.has(c.id) ? "ghost" : "outline"}
                      onClick={() => {
                        const el = fieldIn(root.current, field);
                        if (!el) return;
                        putInto(el, `ICD-10 ${c.code} ${c.title}`);
                        setAdded((s) => new Set(s).add(c.id));
                        outcome(result.suggestionId, "accepted");
                      }}
                    >
                      {added.has(c.id) ? <Check size={13} /> : <Plus size={13} />}
                      {added.has(c.id) ? "Added" : "Add"}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <DraftNotice online={result.online} />
          </>
        )}
      </Shell>
    </div>
  );
}

/* ── c. Clinical note tidy-up ───────────────────────────────────────────── */

/**
 * Inside a note form: tidies the text of one of its fields (the clinician
 * picks which, when there are several), and replaces it only on a click.
 * `names`: the fields offered (their form names); labels come from the page.
 */
export function AiTidyNote({ encounterId, names, namePrefix }: { encounterId: number; names?: string[]; namePrefix?: string }) {
  const root = React.useRef<HTMLDivElement>(null);
  const { pending, result, run, clear } = useAssistant(aiTidyNote);
  const outcome = useOutcome();
  const [fields, setFields] = React.useState<{ name: string; label: string }[]>([]);
  const [chosen, setChosen] = React.useState("");
  const [asked, setAsked] = React.useState("");

  const nameKey = names?.join("|") ?? null;
  React.useEffect(() => {
    const form = root.current?.closest("form");
    if (!form) return;
    const only = nameKey === null ? null : nameKey.split("|");
    const list = Array.from(form.querySelectorAll<HTMLTextAreaElement>("textarea"))
      .filter((t) => t.name && (only ? only.includes(t.name) : namePrefix ? t.name.startsWith(namePrefix) : true))
      .map((t) => ({ name: t.name, label: (t.labels?.[0]?.textContent ?? t.getAttribute("aria-label") ?? t.name).replace(/\s*\*\s*$/, "").trim() }));
    setFields(list);
    setChosen((c) => c || list[0]?.name || "");
  }, [nameKey, namePrefix]);

  if (fields.length === 0) return <div ref={root} hidden />;
  const label = fields.find((f) => f.name === chosen)?.label ?? "the note";

  return (
    <div ref={root}>
      <Shell title="AI Tidy-up" note="Corrects spelling and layout of what you typed, keeping every fact and number. Nothing changes unless you replace the text.">
        <div className="flex flex-wrap items-center gap-[8px]">
          {fields.length > 1 && (
            <Select aria-label="Field to tidy" value={chosen} onChange={(e) => setChosen(e.target.value)} className="h-[30px] w-auto min-w-[180px] text-label">
              {fields.map((f) => (
                <option key={f.name} value={f.name}>
                  {f.label}
                </option>
              ))}
            </Select>
          )}
          <AskButton
            pending={pending}
            onClick={() => {
              const text = fieldIn(root.current, chosen)?.value ?? "";
              setAsked(chosen);
              run({ encounterId: String(encounterId), text });
            }}
          >
            Tidy with AI
          </AskButton>
        </div>
        {result && !result.ok && <Unavailable message={result.message} />}
        {result?.ok && "tidied" in result && (
          <>
            <p className="mt-[10px] whitespace-pre-wrap rounded-control border border-line bg-surface px-[12px] py-[10px] text-label text-ink">{result.tidied}</p>
            {result.warnings.map((w) => (
              <p key={w} className="mt-[6px] text-caption font-medium text-warn">
                {w}
              </p>
            ))}
            <div className="mt-[8px] flex flex-wrap gap-[8px]">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const el = fieldIn(root.current, asked);
                  if (el) putInto(el, result.tidied, true);
                  outcome(result.suggestionId, "accepted");
                  clear();
                }}
              >
                <Check size={13} />
                Replace {fields.find((f) => f.name === asked)?.label ?? label}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  outcome(result.suggestionId, "rejected");
                  clear();
                }}
              >
                <X size={13} />
                Discard
              </Button>
            </div>
            <DraftNotice online={result.online} />
          </>
        )}
      </Shell>
    </div>
  );
}

/* ── d. Triage helper ───────────────────────────────────────────────────── */

const LEVEL_LABEL: Record<string, string> = { red: "Red: immediate", amber: "Amber: urgent", green: "Green: standard" };

/** Inside the casualty intake form: a suggested level from the complaint; the nurse chooses the level themselves. */
export function AiTriage() {
  const root = React.useRef<HTMLDivElement>(null);
  const { pending, result, run } = useAssistant(aiSuggestTriage);
  const outcome = useOutcome();
  const ask = () => {
    const form = root.current?.closest("form");
    const val = (n: string) => {
      const el = form?.elements.namedItem(n);
      return el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el.value : "";
    };
    run({ patientId: val("patientId"), complaint: val("complaint"), arrivalMode: val("arrivalMode") });
  };
  const choose = (level: string, suggestionId: number) => {
    const radio = root.current?.closest("form")?.querySelector<HTMLInputElement>(`input[name="level"][value="${level}"]`);
    if (radio) {
      radio.checked = true;
      radio.dispatchEvent(new Event("change", { bubbles: true }));
      radio.focus();
    }
    outcome(suggestionId, "accepted");
  };
  return (
    <div ref={root} className="mt-[16px] overflow-clip rounded-card border border-line">
      <Shell title="AI Triage Suggestion" note="From the complaint, age, sex and arrival mode. A suggestion only: you decide the level." className="border-b-0">
        <AskButton pending={pending} onClick={ask}>
          Suggest a Level
        </AskButton>
        {result && !result.ok && <Unavailable message={result.message} />}
        {result?.ok && "triage" in result && (
          <TriageAnswer triage={result.triage} onChoose={() => choose(result.triage.level, result.suggestionId)} online={result.online} />
        )}
      </Shell>
    </div>
  );
}

function TriageAnswer({ triage, onChoose, online }: { triage: TriageSuggestion; onChoose: () => void; online: boolean }) {
  return (
    <div className="mt-[10px] rounded-control border border-line bg-surface px-[12px] py-[10px]">
      <p className="text-label text-ink">
        Suggested: <span className="font-semibold">{LEVEL_LABEL[triage.level]}</span>
      </p>
      {triage.reasons.length > 0 && (
        <ul className="mt-[4px] list-disc pl-[18px] text-caption text-ink-2">
          {triage.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {triage.ask.length > 0 && (
        <>
          <p className="mt-[6px] text-caption font-semibold text-ink-2">Check now</p>
          <ul className="list-disc pl-[18px] text-caption text-ink-2">
            {triage.ask.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </>
      )}
      <Button type="button" size="sm" variant="outline" className="mt-[8px]" onClick={onChoose}>
        Choose {LEVEL_LABEL[triage.level].split(":")[0]}
      </Button>
      <DraftNotice online={online} />
    </div>
  );
}

/* ── e, f, h. Explainers and the claim review ───────────────────────────── */

function CopyOrDiscard({ text, suggestionId, onClose }: { text: string; suggestionId: number; onClose: () => void }) {
  const outcome = useOutcome();
  const [copied, setCopied] = React.useState(false);
  return (
    <div className="mt-[8px] flex flex-wrap gap-[8px]">
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false));
          outcome(suggestionId, "accepted");
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {copied ? "Copied" : "Copy Text"}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => {
          outcome(suggestionId, "rejected");
          onClose();
        }}
      >
        <X size={13} />
        Discard
      </Button>
    </div>
  );
}

/** The allergy warnings the hospital's rules found on an encounter's prescription, explained in plain words. */
export function AiInteractionExplainer({ encounterId }: { encounterId: number }) {
  const { pending, result, run, clear } = useAssistant(aiExplainInteractions);
  return (
    <Shell
      title="AI Explainer: Allergies and Interactions"
      note="The allergy warnings come from the hospital's own rules; the AI only explains them. Interaction notes are not checked by those rules: confirm them in a drug reference."
      className="rounded-card border shadow-card"
    >
      <AskButton pending={pending} onClick={() => run({ encounterId: String(encounterId) })}>
        Explain
      </AskButton>
      {result && !result.ok && <Unavailable message={result.message} />}
      {result?.ok && "explanation" in result && (
        <>
          <p className="mt-[10px] text-caption font-semibold text-ink-2">
            Rule findings: {result.findings.length === 0 ? "none" : result.findings.length}
          </p>
          {result.findings.length > 0 && (
            <ul className="list-disc pl-[18px] text-caption text-ink-2">
              {result.findings.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
          <p className="mt-[8px] whitespace-pre-wrap rounded-control border border-line bg-surface px-[12px] py-[10px] text-label text-ink">{result.explanation}</p>
          <CopyOrDiscard text={result.explanation} suggestionId={result.suggestionId} onClose={clear} />
          <DraftNotice online={result.online} />
        </>
      )}
    </Shell>
  );
}

/** A released lab report explained for the patient, in English or Tamil; the clinician reads it before handing it over. */
export function AiLabExplainer({ labOrderId }: { labOrderId: number }) {
  const { pending, result, run, clear } = useAssistant(aiExplainLabReport);
  const [language, setLanguage] = React.useState<string>("en");
  return (
    <Shell
      title="AI Explainer for the Patient"
      note="A plain-language explanation of this released report. Read it before you give it to the patient; it is not saved on the report."
      className="rounded-card border shadow-card"
    >
      <div className="flex flex-wrap items-center gap-[8px]">
        <Select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)} className="h-[30px] w-auto min-w-[140px] text-label">
          {Object.entries(LAB_LANGUAGES).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </Select>
        <AskButton pending={pending} onClick={() => run({ labOrderId: String(labOrderId), language })}>
          Explain for Patient
        </AskButton>
      </div>
      {result && !result.ok && <Unavailable message={result.message} />}
      {result?.ok && "explanation" in result && (
        <>
          <p lang={language} className="mt-[10px] whitespace-pre-wrap rounded-control border border-line bg-surface px-[12px] py-[10px] text-label text-ink">
            {result.explanation}
          </p>
          <CopyOrDiscard text={result.explanation} suggestionId={result.suggestionId} onClose={clear} />
          <DraftNotice online={result.online} />
        </>
      )}
    </Shell>
  );
}

/** The claim pack checklist (the hospital's rules) and an AI review of what is missing. */
export function AiClaimChecker({ encounterId }: { encounterId: number }) {
  const { pending, result, run, clear } = useAssistant(aiReviewClaimPack);
  return (
    <Shell
      title="AI Claim Pack Check"
      note="The checklist is the hospital's own rules on this record; the AI reviews what is missing and what the payer may query."
      className="rounded-card border shadow-card"
    >
      <AskButton pending={pending} onClick={() => run({ encounterId: String(encounterId) })}>
        Check Claim Pack
      </AskButton>
      {result && !result.ok && <Unavailable message={result.message} />}
      {result?.ok && "checklist" in result && (
        <>
          <ul className="mt-[10px] divide-y divide-line overflow-clip rounded-control border border-line bg-surface">
            {(result.checklist as ChecklistItem[]).map((c) => (
              <li key={c.key} className="flex items-start gap-[8px] px-[12px] py-[8px] text-label">
                {c.met ? <Check size={14} className="mt-[2px] shrink-0 text-ok" aria-label="Met" /> : <X size={14} className="mt-[2px] shrink-0 text-critical" aria-label="Not met" />}
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-ink">{c.item}</span>
                  <span className="text-ink-3"> · {c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-[8px] whitespace-pre-wrap rounded-control border border-line bg-surface px-[12px] py-[10px] text-label text-ink">{result.review}</p>
          <CopyOrDiscard text={result.review} suggestionId={result.suggestionId} onClose={clear} />
          <DraftNotice online={result.online} />
        </>
      )}
    </Shell>
  );
}
