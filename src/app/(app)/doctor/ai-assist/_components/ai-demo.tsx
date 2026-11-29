"use client";

import * as React from "react";
import { AlertTriangle, Bot, Check, ClipboardList, Info, Mic, RotateCcw, Send, Square, User } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AiTab } from "./ai-tabs";

/*
 * Frontend-only demonstration. Every value below is sample data: no request
 * leaves the browser, no patient record is read, nothing is saved.
 */



const PATIENT = {
  name: "Sample Patient (demo)",
  uhid: "DEMO-000123",
  age: 58,
  sex: "Male",
  blood: "B+",
  visit: "OPD, General Medicine",
  complaint: "Breathlessness on exertion for 2 weeks, ankle swelling for 5 days",
};

const DEMO_NOTE = "Demonstration only. Sample data and simulated responses; not clinical advice.";

function DemoNotice() {
  return (
    <p className="flex items-start gap-[8px] rounded-[8px] border border-line bg-surface-3 px-[12px] py-[8px] text-label text-ink-3" data-ai-demo-notice>
      <Info className="mt-[2px] h-4 w-4 shrink-0" aria-hidden />
      {DEMO_NOTE}
    </p>
  );
}

function PatientStrip() {
  return (
    <div className="flex flex-wrap items-center gap-x-[24px] gap-y-[8px] rounded-[8px] border border-line bg-surface px-[16px] py-[12px] text-body">
      <span className="font-semibold text-ink">{PATIENT.name}</span>
      <span className="text-ink-3">{PATIENT.uhid}</span>
      <span className="text-ink-2">
        {PATIENT.age} y · {PATIENT.sex} · {PATIENT.blood}
      </span>
      <span className="text-ink-2">{PATIENT.visit}</span>
      <Badge tone="critical">Allergy: Penicillin</Badge>
    </div>
  );
}

/* ── 1. Clinical Copilot ─────────────────────────────────────────────────── */

type Msg = { from: "doctor" | "ai"; text: string; points?: string[] };

const CANNED: { match: RegExp; reply: Msg }[] = [
  {
    match: /differential|diagnos|ddx/i,
    reply: {
      from: "ai",
      text: "Considering exertional breathlessness with bilateral ankle oedema in a 58-year-old with hypertension and diabetes:",
      points: [
        "Heart failure (likely HFpEF given long-standing hypertension): check NT-proBNP and echocardiogram.",
        "Chronic kidney disease with fluid overload: creatinine is up from 1.2 to 1.6 mg/dL.",
        "Medication effect: amlodipine commonly causes ankle oedema.",
        "Less likely: anaemia, thyroid disease, COPD (non-smoker).",
      ],
    },
  },
  {
    match: /investig|test|lab|workup/i,
    reply: {
      from: "ai",
      text: "Suggested investigations for this presentation:",
      points: ["NT-proBNP", "2D echocardiogram", "Renal function with electrolytes", "Urine albumin-creatinine ratio", "ECG and chest X-ray", "Thyroid profile"],
    },
  },
  {
    match: /dose|renal|kidney|metformin/i,
    reply: {
      from: "ai",
      text: "With eGFR around 45 mL/min/1.73m²:",
      points: [
        "Metformin: continue, review dose; maximum 1000 mg/day at this eGFR.",
        "Avoid NSAIDs.",
        "Recheck renal function in 2–4 weeks if diuretics are started.",
      ],
    },
  },
];

const FALLBACK: Msg = {
  from: "ai",
  text: "In a live system I would answer from this patient's record and cited guidelines. In this demo, try asking for a differential diagnosis, investigations, or renal dosing.",
};

const STARTERS = ["Differential diagnosis for this presentation?", "Which investigations should I order?", "Is metformin safe with this renal function?"];

function Copilot() {
  const [msgs, setMsgs] = React.useState<Msg[]>([
    { from: "ai", text: `Hello Doctor. I have the sample record for ${PATIENT.name} open: ${PATIENT.complaint.toLowerCase()}. How can I help?` },
  ]);
  const [draft, setDraft] = React.useState("");
  const [thinking, setThinking] = React.useState(false);
  const endRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [msgs, thinking]);

  function ask(q: string) {
    const text = q.trim();
    if (!text || thinking) return;
    setMsgs((m) => [...m, { from: "doctor", text }]);
    setDraft("");
    setThinking(true);
    const reply = CANNED.find((c) => c.match.test(text))?.reply ?? FALLBACK;
    window.setTimeout(() => {
      setMsgs((m) => [...m, reply]);
      setThinking(false);
    }, 900);
  }

  return (
    <div className="grid gap-[24px] xl:grid-cols-[minmax(0,1fr)_320px]">
      <Panel title="Clinical Copilot" note="simulated">
        <div className="flex h-[460px] flex-col">
          <div className="flex-1 space-y-[16px] overflow-y-auto pr-[4px]" aria-live="polite" data-ai-chat>
            {msgs.map((m, i) => (
              <div key={i} className={cn("flex gap-[12px]", m.from === "doctor" && "flex-row-reverse")}>
                <span
                  className={cn(
                    "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border",
                    m.from === "ai" ? "border-accent-border bg-accent-soft text-accent" : "border-line bg-surface-2 text-ink-2"
                  )}
                  aria-hidden
                >
                  {m.from === "ai" ? <Bot className="h-4 w-4" /> : <User className="h-4 w-4" />}
                </span>
                <div
                  className={cn(
                    "max-w-[85%] rounded-[8px] border px-[14px] py-[10px] text-body",
                    m.from === "ai" ? "border-line bg-surface text-ink" : "border-accent-border bg-accent-soft text-ink"
                  )}
                >
                  <p>{m.text}</p>
                  {m.points && (
                    <ul className="mt-[8px] list-disc space-y-[4px] pl-[18px] text-ink-2">
                      {m.points.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ))}
            {thinking && <p className="pl-[44px] text-label text-ink-3">Copilot is preparing a response…</p>}
            <div ref={endRef} />
          </div>
          <div className="mt-[12px] flex flex-wrap gap-[8px]">
            {STARTERS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => ask(s)}
                className="rounded-full border border-line bg-surface px-[12px] py-[4px] text-label text-ink-2 hover:border-accent-border hover:text-accent"
              >
                {s}
              </button>
            ))}
          </div>
          {/* No <form>: nothing is submitted anywhere; Enter in the box sends the question to the simulation. */}
          <div className="mt-[12px] flex gap-[8px]">
            <label className="sr-only" htmlFor="ai-copilot-input">
              Ask the copilot
            </label>
            <input
              id="ai-copilot-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  ask(draft);
                }
              }}
              placeholder="Ask about this patient…"
              className="h-10 min-w-0 flex-1 rounded-[8px] border border-line-2 bg-surface px-[12px] text-body text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
            />
            <Button type="button" onClick={() => ask(draft)} disabled={!draft.trim() || thinking}>
              <Send className="h-4 w-4" aria-hidden />
              Send
            </Button>
          </div>
        </div>
      </Panel>
      <div className="space-y-[16px]">
        <Panel title="Context in Use">
          <dl className="space-y-[8px] text-body">
            {[
              ["Complaint", PATIENT.complaint],
              ["History", "Hypertension 10 y, Type 2 diabetes 6 y"],
              ["Current medicines", "Amlodipine 10 mg, Metformin 500 mg BD, Atorvastatin 20 mg"],
              ["Latest vitals", "BP 152/94, HR 92, SpO₂ 95%, Wt 82 kg"],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-label text-ink-3">{k}</dt>
                <dd className="text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        <DemoNotice />
      </div>
    </div>
  );
}

/* ── 2. Patient Summary ──────────────────────────────────────────────────── */

const VISITS = [
  { date: "12 Nov 2026", type: "OPD", doctor: "Dr. Ramesh Varma", note: "BP uncontrolled; amlodipine increased to 10 mg." },
  { date: "03 Aug 2026", type: "OPD", doctor: "Dr. Anitha Reddy", note: "HbA1c 7.8%; diet counselling, metformin continued." },
  { date: "21 Mar 2026", type: "IPD (3 days)", doctor: "Dr. Ramesh Varma", note: "Admitted with viral pneumonia; recovered, discharged on oral antibiotics." },
];

function PatientSummary() {
  return (
    <div className="space-y-[24px]">
      <PatientStrip />
      <Panel title="AI Clinical Summary" note="simulated">
        <p className="text-body text-ink">
          58-year-old man with hypertension (10 years) and type 2 diabetes (6 years), presenting with two weeks of exertional breathlessness and five days of
          bilateral ankle swelling. Blood pressure has stayed above target despite an amlodipine increase in November. Creatinine has risen from 1.2 to 1.6 mg/dL
          over eight months. Penicillin allergy (rash). One admission this year for pneumonia, fully recovered.
        </p>
        <div className="mt-[12px] flex flex-wrap gap-[8px]">
          <Badge tone="warn">BP above target</Badge>
          <Badge tone="warn">Creatinine rising</Badge>
          <Badge tone="info">Consider heart failure work-up</Badge>
        </div>
      </Panel>
      <div className="grid gap-[24px] lg:grid-cols-3">
        <Panel title="Problems">
          <ul className="space-y-[8px] text-body">
            <li className="flex justify-between gap-[8px]"><span>Essential hypertension</span><span className="text-ink-3">2016</span></li>
            <li className="flex justify-between gap-[8px]"><span>Type 2 diabetes mellitus</span><span className="text-ink-3">2020</span></li>
            <li className="flex justify-between gap-[8px]"><span>Dyslipidaemia</span><span className="text-ink-3">2021</span></li>
          </ul>
        </Panel>
        <Panel title="Current Medicines">
          <ul className="space-y-[8px] text-body">
            <li>Amlodipine 10 mg, once daily</li>
            <li>Metformin 500 mg, twice daily</li>
            <li>Atorvastatin 20 mg, at night</li>
          </ul>
        </Panel>
        <Panel title="Allergies">
          <ul className="space-y-[8px] text-body">
            <li className="flex items-center justify-between gap-[8px]">
              <span>Penicillin</span>
              <Badge tone="critical">Rash · Moderate</Badge>
            </li>
            <li className="text-ink-3">No food allergies recorded</li>
          </ul>
        </Panel>
      </div>
      <Panel title="Previous Visits">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body">
            <thead className="text-label text-ink-3">
              <tr className="border-b border-line">
                <th className="py-[8px] pr-[16px] font-medium">Date</th>
                <th className="py-[8px] pr-[16px] font-medium">Type</th>
                <th className="py-[8px] pr-[16px] font-medium">Doctor</th>
                <th className="py-[8px] font-medium">Summary</th>
              </tr>
            </thead>
            <tbody>
              {VISITS.map((v) => (
                <tr key={v.date} className="border-b border-line last:border-0">
                  <td className="whitespace-nowrap py-[10px] pr-[16px]">{v.date}</td>
                  <td className="whitespace-nowrap py-[10px] pr-[16px]">{v.type}</td>
                  <td className="whitespace-nowrap py-[10px] pr-[16px]">{v.doctor}</td>
                  <td className="py-[10px] text-ink-2">{v.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <DemoNotice />
    </div>
  );
}

/* ── 3. Voice to EMR ─────────────────────────────────────────────────────── */

const TRANSCRIPT =
  "Patient complains of breathlessness on climbing one flight of stairs for two weeks and swelling of both ankles for five days. No chest pain. No orthopnoea. On examination, pitting oedema both ankles, JVP not raised, bilateral basal crepitations. Plan NT-proBNP, echo and renal function. Review in one week.";

const FIELDS: { label: string; value: string }[] = [
  { label: "Chief Complaint", value: "Breathlessness on exertion (2 weeks); bilateral ankle swelling (5 days)" },
  { label: "History of Present Illness", value: "Breathless on one flight of stairs. No chest pain, no orthopnoea." },
  { label: "Examination", value: "Bilateral pitting pedal oedema. JVP not raised. Bilateral basal crepitations." },
  { label: "Plan", value: "NT-proBNP, 2D echo, renal function tests." },
  { label: "Follow-up", value: "Review in 1 week" },
];

function VoiceToEmr() {
  const [state, setState] = React.useState<"idle" | "recording" | "processing" | "done">("idle");
  const [seconds, setSeconds] = React.useState(0);
  const [shown, setShown] = React.useState("");

  React.useEffect(() => {
    if (state !== "recording") return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    const words = TRANSCRIPT.split(" ");
    let i = 0;
    const w = window.setInterval(() => {
      i += 1;
      setShown(words.slice(0, i).join(" "));
      if (i >= words.length) window.clearInterval(w);
    }, 120);
    return () => {
      window.clearInterval(t);
      window.clearInterval(w);
    };
  }, [state]);

  function stop() {
    setShown(TRANSCRIPT);
    setState("processing");
    window.setTimeout(() => setState("done"), 1000);
  }

  function reset() {
    setState("idle");
    setSeconds(0);
    setShown("");
  }

  const mmss = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <div className="space-y-[24px]">
      <PatientStrip />
      <div className="grid gap-[24px] xl:grid-cols-2">
        <Panel title="Dictation" note="simulated">
          <div className="flex flex-col items-center gap-[16px] py-[8px]">
            <button
              type="button"
              onClick={() => (state === "recording" ? stop() : state === "idle" ? setState("recording") : undefined)}
              disabled={state === "processing"}
              aria-pressed={state === "recording"}
              aria-label={state === "recording" ? "Stop recording" : "Start recording"}
              className={cn(
                "relative flex h-20 w-20 items-center justify-center rounded-full border-2 transition-colors",
                state === "recording" ? "border-critical bg-critical text-white" : "border-accent bg-accent text-white hover:bg-accent-hover",
                state === "processing" && "opacity-60"
              )}
            >
              {state === "recording" && <span className="absolute inset-0 animate-ping rounded-full border-2 border-critical opacity-40" aria-hidden />}
              {state === "recording" ? <Square className="h-7 w-7" aria-hidden /> : <Mic className="h-8 w-8" aria-hidden />}
            </button>
            <div className="text-center">
              <p className="text-body font-medium text-ink" data-voice-state>
                {state === "idle" && "Tap to start dictation"}
                {state === "recording" && `Recording ${mmss}`}
                {state === "processing" && "Structuring the note…"}
                {state === "done" && "Note structured"}
              </p>
              {state === "recording" && (
                <div className="mt-[8px] flex h-6 items-end justify-center gap-[3px]" aria-hidden>
                  {Array.from({ length: 16 }, (_, i) => (
                    <span key={i} className="w-[3px] animate-pulse rounded-full bg-accent" style={{ height: `${30 + ((i * 37) % 70)}%`, animationDelay: `${(i % 5) * 120}ms` }} />
                  ))}
                </div>
              )}
            </div>
            {state === "done" && (
              <Button type="button" variant="outline" onClick={reset}>
                <RotateCcw className="h-4 w-4" aria-hidden />
                Record Again
              </Button>
            )}
          </div>
          <div className="mt-[16px]">
            <p className="text-label text-ink-3">Transcript</p>
            <p className="mt-[6px] min-h-[96px] rounded-[8px] border border-line bg-surface-3 p-[12px] text-body text-ink-2" data-voice-transcript>
              {shown || "The transcript appears here as you speak."}
            </p>
          </div>
        </Panel>
        <Panel title="EMR Fields" note={state === "done" ? "filled from dictation: review before saving" : "waiting for dictation"}>
          <div className="space-y-[12px]">
            {FIELDS.map((f) => (
              <div key={f.label}>
                <label className="text-label text-ink-3">{f.label}</label>
                <div
                  className={cn(
                    "mt-[4px] min-h-[40px] rounded-[8px] border px-[12px] py-[8px] text-body",
                    state === "done" ? "border-accent-border bg-accent-soft text-ink" : "border-line bg-surface text-ink-3"
                  )}
                  data-voice-field={f.label}
                >
                  {state === "done" ? f.value : "-"}
                </div>
              </div>
            ))}
          </div>
          {state === "done" && (
            <div className="mt-[16px] flex flex-wrap gap-[8px]">
              <Button type="button" disabled title="Demo only: nothing is saved">
                <Check className="h-4 w-4" aria-hidden />
                Accept into Note
              </Button>
              <span className="self-center text-label text-ink-3">Disabled in the demo; nothing is saved.</span>
            </div>
          )}
        </Panel>
      </div>
      <DemoNotice />
    </div>
  );
}

/* ── 4. Investigation Summary ────────────────────────────────────────────── */

const RESULTS: { test: string; value: string; range: string; flag: "high" | "low" | "normal"; date: string }[] = [
  { test: "NT-proBNP", value: "1,240 pg/mL", range: "< 125", flag: "high", date: "28 Nov 2026" },
  { test: "Serum creatinine", value: "1.6 mg/dL", range: "0.7–1.3", flag: "high", date: "28 Nov 2026" },
  { test: "eGFR", value: "45 mL/min/1.73m²", range: "> 90", flag: "low", date: "28 Nov 2026" },
  { test: "Potassium", value: "4.9 mmol/L", range: "3.5–5.1", flag: "normal", date: "28 Nov 2026" },
  { test: "HbA1c", value: "7.6 %", range: "< 6.5", flag: "high", date: "28 Nov 2026" },
  { test: "Haemoglobin", value: "12.9 g/dL", range: "13–17", flag: "low", date: "28 Nov 2026" },
  { test: "TSH", value: "2.1 mIU/L", range: "0.4–4.0", flag: "normal", date: "28 Nov 2026" },
];

const FLAG: Record<"high" | "low" | "normal", { tone: "critical" | "warn" | "ok"; word: string }> = {
  high: { tone: "critical", word: "High" },
  low: { tone: "warn", word: "Low" },
  normal: { tone: "ok", word: "Normal" },
};

function Investigations() {
  const flagged = RESULTS.filter((r) => r.flag !== "normal").length;
  return (
    <div className="space-y-[24px]">
      <PatientStrip />
      <Panel title="AI Investigation Summary" note="simulated">
        <ul className="space-y-[8px] text-body text-ink">
          <li className="flex gap-[8px]"><AlertTriangle className="mt-[3px] h-4 w-4 shrink-0 text-critical" aria-hidden />NT-proBNP is markedly raised (1,240 pg/mL), supporting heart failure in this clinical picture. An echocardiogram is advised.</li>
          <li className="flex gap-[8px]"><AlertTriangle className="mt-[3px] h-4 w-4 shrink-0 text-warn" aria-hidden />Renal function has declined: creatinine 1.6 mg/dL (1.2 in March), eGFR 45: CKD stage 3a range. Review metformin dose and avoid nephrotoxic drugs.</li>
          <li className="flex gap-[8px]"><Info className="mt-[3px] h-4 w-4 shrink-0 text-info" aria-hidden />HbA1c 7.6% is above target but improved from 7.8%. Mild anaemia (Hb 12.9). Potassium and thyroid function are normal.</li>
        </ul>
      </Panel>
      <Panel title="Results" actions={<Badge tone="warn">{flagged} flagged</Badge>}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body">
            <thead className="text-label text-ink-3">
              <tr className="border-b border-line">
                <th className="py-[8px] pr-[16px] font-medium">Test</th>
                <th className="py-[8px] pr-[16px] font-medium">Result</th>
                <th className="py-[8px] pr-[16px] font-medium">Reference</th>
                <th className="py-[8px] pr-[16px] font-medium">Flag</th>
                <th className="py-[8px] font-medium">Date</th>
              </tr>
            </thead>
            <tbody>
              {RESULTS.map((r) => (
                <tr key={r.test} className="border-b border-line last:border-0" data-result-flag={r.flag}>
                  <td className="py-[10px] pr-[16px] font-medium text-ink">{r.test}</td>
                  <td className={cn("whitespace-nowrap py-[10px] pr-[16px] tabular-nums", r.flag !== "normal" && "font-semibold")}>{r.value}</td>
                  <td className="whitespace-nowrap py-[10px] pr-[16px] text-ink-3">{r.range}</td>
                  <td className="py-[10px] pr-[16px]"><Badge tone={FLAG[r.flag].tone}>{FLAG[r.flag].word}</Badge></td>
                  <td className="whitespace-nowrap py-[10px] text-ink-3">{r.date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Imaging">
        <div className="space-y-[4px] text-body">
          <p className="font-medium text-ink">Chest X-ray PA view · 28 Nov 2026</p>
          <p className="text-ink-2">Mild cardiomegaly (CTR 0.56). Bilateral small pleural effusions. No consolidation.</p>
          <p className="text-label text-ink-3">AI note: consistent with fluid overload; correlate with echocardiogram.</p>
        </div>
      </Panel>
      <DemoNotice />
    </div>
  );
}

/* ── 5. Prescription Assistant ───────────────────────────────────────────── */

type RxLine = { drug: string; dose: string; freq: string; days: string };

const SUGGESTIONS: { line: RxLine; reason: string }[] = [
  { line: { drug: "Furosemide 40 mg tablet", dose: "1 tablet", freq: "Once morning", days: "7" }, reason: "Fluid overload with raised NT-proBNP." },
  { line: { drug: "Telmisartan 40 mg tablet", dose: "1 tablet", freq: "Once morning", days: "30" }, reason: "BP above target; renal and cardiac protection in diabetes." },
  { line: { drug: "Amoxicillin 500 mg capsule", dose: "1 capsule", freq: "TDS", days: "5" }, reason: "Shown to demonstrate an allergy warning." },
];

function warningsFor(lines: RxLine[]): { tone: "critical" | "warn" | "info"; text: string }[] {
  const out: { tone: "critical" | "warn" | "info"; text: string }[] = [];
  const has = (re: RegExp) => lines.some((l) => re.test(l.drug));
  if (has(/amoxicillin|penicillin|ampicillin/i)) out.push({ tone: "critical", text: "Allergy: Amoxicillin is a penicillin. This patient has a recorded penicillin allergy (rash)." });
  if (has(/furosemide/i) && has(/telmisartan/i)) out.push({ tone: "warn", text: "Furosemide with telmisartan: monitor creatinine and potassium within 1–2 weeks." });
  if (has(/metformin/i)) out.push({ tone: "info", text: "eGFR 45: keep metformin at or below 1000 mg/day (current 500 mg BD is within range)." });
  return out;
}

function PrescriptionAssistant() {
  const [lines, setLines] = React.useState<RxLine[]>([{ drug: "Metformin 500 mg tablet", dose: "1 tablet", freq: "BD", days: "30" }]);
  const added = new Set(lines.map((l) => l.drug));
  const warnings = warningsFor(lines);

  return (
    <div className="space-y-[24px]">
      <PatientStrip />
      <div className="grid gap-[24px] xl:grid-cols-[minmax(0,1fr)_360px]">
        <Panel title="Prescription Draft" note="demo: not saved">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-body">
              <thead className="text-label text-ink-3">
                <tr className="border-b border-line">
                  <th className="py-[8px] pr-[16px] font-medium">Medicine</th>
                  <th className="py-[8px] pr-[16px] font-medium">Dose</th>
                  <th className="py-[8px] pr-[16px] font-medium">Frequency</th>
                  <th className="py-[8px] pr-[16px] font-medium">Days</th>
                  <th className="py-[8px] font-medium"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.drug} className="border-b border-line last:border-0" data-rx-line>
                    <td className="py-[10px] pr-[16px] font-medium text-ink">{l.drug}</td>
                    <td className="whitespace-nowrap py-[10px] pr-[16px]">{l.dose}</td>
                    <td className="whitespace-nowrap py-[10px] pr-[16px]">{l.freq}</td>
                    <td className="py-[10px] pr-[16px] tabular-nums">{l.days}</td>
                    <td className="py-[10px] text-right">
                      <button type="button" className="text-label text-ink-3 hover:text-critical" onClick={() => setLines((ls) => ls.filter((x) => x.drug !== l.drug))}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {lines.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-[16px] text-center text-ink-3">No medicines yet. Add one from the suggestions.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-[16px] space-y-[8px]" aria-live="polite" data-rx-warnings>
            {warnings.map((w) => (
              <div
                key={w.text}
                className={cn(
                  "flex items-start gap-[8px] rounded-[8px] border px-[12px] py-[8px] text-body",
                  w.tone === "critical" && "border-critical/40 bg-critical/5 text-critical",
                  w.tone === "warn" && "border-warn/40 bg-warn/5 text-ink",
                  w.tone === "info" && "border-line bg-surface-3 text-ink-2"
                )}
              >
                {w.tone === "info" ? <Info className="mt-[2px] h-4 w-4 shrink-0" aria-hidden /> : <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden />}
                {w.text}
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="AI Suggestions" note="simulated">
          <ul className="space-y-[12px]">
            {SUGGESTIONS.map((s) => (
              <li key={s.line.drug} className="rounded-[8px] border border-line p-[12px]">
                <p className="font-medium text-ink">{s.line.drug}</p>
                <p className="text-label text-ink-3">
                  {s.line.dose} · {s.line.freq} · {s.line.days} days
                </p>
                <p className="mt-[6px] text-body text-ink-2">{s.reason}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-[8px]"
                  disabled={added.has(s.line.drug)}
                  onClick={() => setLines((ls) => [...ls, s.line])}
                >
                  {added.has(s.line.drug) ? <Check className="h-4 w-4" aria-hidden /> : <ClipboardList className="h-4 w-4" aria-hidden />}
                  {added.has(s.line.drug) ? "Added" : "Add to Draft"}
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <DemoNotice />
    </div>
  );
}

export function AiDemo({ tab }: { tab: AiTab }) {
  switch (tab) {
    case "summary":
      return <PatientSummary />;
    case "voice":
      return <VoiceToEmr />;
    case "investigations":
      return <Investigations />;
    case "prescription":
      return <PrescriptionAssistant />;
    default:
      return <Copilot />;
  }
}
