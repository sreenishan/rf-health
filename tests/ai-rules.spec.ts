import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as schema from "../src/lib/db/schema";
import { ACTION_ROLES, ADMIN_REFUSED, AI_ASSIST_ACTIONS, canAct } from "../src/lib/action-roles";
import { NAV_BY_ROLE, canAccess, type Role } from "../src/lib/access";
import {
  DEFAULT_ONLINE_MODEL,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  aiConfigFrom,
  aiEnvOf,
  aiStatusLines,
  isPrivateHost,
  timeoutFrom,
} from "../src/lib/ai/config";
import { PLACEHOLDER_NOTE, ageSexLine, deidentify, identifierLeaks, type PatientIdentifiers } from "../src/lib/ai/deidentify";
import { AI_FEATURES, AI_FEATURE_KEYS, aiFeatureAllowed } from "../src/lib/ai/features";
import { codingHrefWith, constrainIcdSuggestions, icdSearchTerms, normaliseIcdCode } from "../src/lib/ai/icd";
import { addedNumbers, extractJson, missingNumbers, plainAnswer } from "../src/lib/ai/parse";
import {
  DISCHARGE_DRAFT_KEYS,
  claimPrompt,
  dischargePrompt,
  icdPrompt,
  interactionPrompt,
  labExplainerPrompt,
  parseDischargeDraft,
  parseIcdSuggestions,
  parseTriage,
  tidyPrompt,
  triagePrompt,
  type DischargeFacts,
} from "../src/lib/ai/prompts";
import { ANTHROPIC_URL, ANTHROPIC_VERSION, anthropicProvider, chatCompletionsUrl, completeWithTimeout, localProvider, providerFor, type FetchLike } from "../src/lib/ai/provider";
import { claimChecklist, checklistGaps, type ClaimPackFacts } from "../src/lib/ai/claim";

/**
 * The AI assistants as pure rules (no page, no server, no database, no
 * network: every adapter gets a fake fetch). Patient privacy first: off by
 * default, online only with the administrator's consent, identifiers removed
 * before anything is sent, answers constrained to the hospital's own data,
 * and only the roles the actions allow.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
const ROLES = Object.keys(NAV_BY_ROLE) as Role[];

/* ── Provider selection: off by default ─────────────────────────────────── */

test("AI is off with no environment, and each provider needs every variable it reads", () => {
  expect(aiConfigFrom({}, null)).toMatchObject({ enabled: false, provider: null });
  expect(aiConfigFrom({}, { allowOnlinePatientData: true }).enabled, "consent alone switches nothing on").toBe(false);
  expect(aiConfigFrom({ AI_PROVIDER: "  " }, null).enabled).toBe(false);
  expect(aiConfigFrom({ AI_PROVIDER: "openai", ANTHROPIC_API_KEY: "k" }, { allowOnlinePatientData: true }).enabled, "an unknown provider").toBe(false);
  // Keys present without AI_PROVIDER: still off.
  expect(aiConfigFrom({ ANTHROPIC_API_KEY: "k", AI_LOCAL_URL: "http://127.0.0.1:11434", AI_LOCAL_MODEL: "m" }, { allowOnlinePatientData: true }).enabled).toBe(false);

  expect(aiConfigFrom({ AI_PROVIDER: "local" }, null).enabled).toBe(false);
  expect(aiConfigFrom({ AI_PROVIDER: "local", AI_LOCAL_URL: "http://127.0.0.1:11434" }, null).enabled, "no model").toBe(false);
  expect(aiConfigFrom({ AI_PROVIDER: "local", AI_LOCAL_MODEL: "llama3.1:8b" }, null).enabled, "no URL").toBe(false);
});

test("a local model must be inside the hospital network; it needs no consent and is never online", () => {
  const local = aiConfigFrom({ AI_PROVIDER: "local", AI_LOCAL_URL: "http://127.0.0.1:11434/", AI_LOCAL_MODEL: "llama3.1:8b" }, null);
  expect(local).toMatchObject({ enabled: true, provider: "local", url: "http://127.0.0.1:11434", model: "llama3.1:8b", online: false, apiKey: null });
  for (const host of ["localhost", "127.0.0.1", "10.0.4.20", "172.16.0.9", "172.31.255.1", "192.168.1.50", "169.254.10.1", "[::1]", "ai-server", "ai.hospital.local", "gpu.lan", "fd12:3456::1"])
    expect(isPrivateHost(host.replace(/^\[|\]$/g, "")), host).toBe(true);
  for (const host of ["api.openai.com", "8.8.8.8", "172.32.0.1", "192.169.0.1", "my-llm.example.com", "2001:db8::1", "300.1.1.1"]) expect(isPrivateHost(host), host).toBe(false);
  const outside = aiConfigFrom({ AI_PROVIDER: "local", AI_LOCAL_URL: "https://api.example.com", AI_LOCAL_MODEL: "m" }, { allowOnlinePatientData: true });
  expect(outside.enabled, "a public 'local' URL is refused, consent or not").toBe(false);
  expect(aiConfigFrom({ AI_PROVIDER: "local", AI_LOCAL_URL: "ftp://127.0.0.1", AI_LOCAL_MODEL: "m" }, null).enabled).toBe(false);
  expect(aiConfigFrom({ AI_PROVIDER: "local", AI_LOCAL_URL: "http://user:pw@127.0.0.1", AI_LOCAL_MODEL: "m" }, null).enabled).toBe(false);
  expect(aiConfigFrom({ AI_PROVIDER: "local", AI_LOCAL_URL: "not a url", AI_LOCAL_MODEL: "m" }, null).enabled).toBe(false);
});

test("online AI needs the key AND the administrator's consent; without a readable setting it stays off", () => {
  const env = { AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "test-key" };
  expect(aiConfigFrom({ AI_PROVIDER: "anthropic" }, { allowOnlinePatientData: true }).enabled, "no key").toBe(false);
  expect(aiConfigFrom(env, null).enabled, "the setting cannot be read (no table)").toBe(false);
  expect(aiConfigFrom(env, { allowOnlinePatientData: false }).enabled, "consent not given").toBe(false);
  const on = aiConfigFrom(env, { allowOnlinePatientData: true });
  expect(on).toMatchObject({ enabled: true, provider: "anthropic", model: DEFAULT_ONLINE_MODEL, online: true, timeoutMs: DEFAULT_TIMEOUT_MS });
  expect(aiConfigFrom({ ...env, AI_ONLINE_MODEL: "claude-sonnet-5-5" }, { allowOnlinePatientData: true })).toMatchObject({ model: "claude-sonnet-5-5" });
  expect(DEFAULT_ONLINE_MODEL).toBe("claude-opus-5-5");
});

test("the timeout is clamped, and the status page names variables without showing a secret", () => {
  expect(timeoutFrom(undefined)).toBe(DEFAULT_TIMEOUT_MS);
  expect(timeoutFrom("abc")).toBe(DEFAULT_TIMEOUT_MS);
  expect(timeoutFrom("1")).toBe(MIN_TIMEOUT_MS);
  expect(timeoutFrom("99999999")).toBe(MAX_TIMEOUT_MS);
  expect(timeoutFrom("30000")).toBe(30000);
  const secret = "sk-ant-THIS-MUST-NEVER-SHOW";
  const lines = aiStatusLines({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: secret, AI_LOCAL_API_KEY: "local-secret" });
  expect(JSON.stringify(lines)).not.toContain(secret);
  expect(JSON.stringify(lines)).not.toContain("local-secret");
  expect(lines.find((l) => l.label === "ANTHROPIC_API_KEY")?.value).toBe("Set");
  const localLines = aiStatusLines({ AI_PROVIDER: "local", AI_LOCAL_URL: "http://10.0.0.5:11434/v1?token=abc", AI_LOCAL_MODEL: "m" });
  expect(localLines.find((l) => l.label === "AI_LOCAL_URL")?.value, "only the origin, never a query string").toBe("http://10.0.0.5:11434");
  expect(aiEnvOf({ AI_PROVIDER: "local", DATABASE_URL: "postgres://x" })).not.toHaveProperty("DATABASE_URL");
});

/* ── De-identification ──────────────────────────────────────────────────── */

const IDS: PatientIdentifiers = {
  name: "Smt. Lakshmi Narayanan",
  uhid: "RFH/2026/00042",
  phone: "9000000042",
  address: "12, Gandhi Street, Mylapore, Chennai 600004",
  aadhaar: "2345 6789 0123",
  otherNames: ["Ravi Narayanan"],
  otherPhones: ["90001 00042"],
};

test("the name, UHID, phones, Aadhaar, address, e-mail and attendant are removed, in any spelling or spacing", () => {
  const text = [
    "Lakshmi Narayanan (RFH/2026/00042), 54F, c/o fever x 3 days. LAKSHMI says it began at home in Mylapore.",
    "Phone +91 90000 00042, alt 9000000042. Attendant Ravi on 9000100042.",
    "Aadhaar 2345-6789-0123; another 4321 8765 2109. Mail lakshmi.n@example.com. Lives at 12, Gandhi Street, Chennai 600004.",
    "Old card RFH/2025/00007. Office 044-24981234. Other mobile 7012345678.",
  ].join("\n");
  const { text: out, redactions } = deidentify(text, IDS);
  for (const leaked of ["Lakshmi", "LAKSHMI", "Narayanan", "RFH/2026/00042", "RFH/2025/00007", "90000 00042", "9000000042", "9000100042", "Ravi", "2345-6789-0123", "4321 8765 2109", "lakshmi.n@example.com", "Gandhi Street", "Mylapore", "Chennai", "600004", "24981234", "7012345678"])
    expect(out, leaked).not.toContain(leaked);
  expect(out).toContain("[PATIENT]");
  expect(out).toContain("[UHID]");
  expect(out).toContain("[PHONE]");
  expect(out).toContain("[ID]");
  expect(out).toContain("[ADDRESS]");
  expect(out).toContain("[EMAIL]");
  expect(out).toContain("[PERSON]");
  expect(redactions).toBeGreaterThan(10);
  expect(identifierLeaks(out, IDS), "nothing known is left").toEqual([]);
});

test("clinical content and numbers are kept", () => {
  const clinical = "BP 120/80 mmHg, pulse 96/min, SpO2 97%, Hb 9.8 g/dL, platelets 250000 /cumm, creatinine 1.2. Inj. Ceftriaxone 1 g IV BD x 5 days. Day 3 of stay.";
  expect(deidentify(clinical, IDS).text).toBe(clinical);
  expect(deidentify("Ganga is afebrile", { name: "Ganga Devi" }).text, "over-redaction is accepted").toBe("[PATIENT] is afebrile");
  // Honorifics and short words never become identifiers on their own.
  expect(deidentify("Dr. advised rest. Mr review.", { name: "Mr. Al Dr" }).text).toBe("Dr. advised rest. Mr review.");
});

test("the leak check finds what is still there, without its value", () => {
  expect(identifierLeaks("Seen with Lakshmi today", IDS)).toEqual(["name"]);
  expect(identifierLeaks("call 90000-00042", IDS)).toContain("phone");
  expect(identifierLeaks("from Mylapore", IDS)).toContain("address");
  expect(identifierLeaks("card RFH/2026/00042", IDS)).toContain("UHID");
  expect(identifierLeaks("id 2345 6789 0123", IDS)).toEqual(expect.arrayContaining(["Aadhaar"]));
  expect(identifierLeaks("remains maintained", { address: "Main Road, Town" }), "a part matches whole words only").toEqual([]);
});

test("age and sex only: ninety and over is a band", () => {
  expect(ageSexLine(54, "F")).toBe("54-year-old female");
  expect(ageSexLine(7, "M")).toBe("7-year-old male");
  expect(ageSexLine(93, "M")).toBe("Male aged 90 or over");
  expect(ageSexLine(null, "O")).toBe("Adult patient (age not recorded)");
});

/* ── Prompt builders ────────────────────────────────────────────────────── */

const FACTS: DischargeFacts = {
  patient: "54-year-old female",
  department: "General Medicine",
  admitted: "26 Nov 2026, 10:15 am",
  stayDays: 4,
  notes: [{ title: "Consultation note", when: "26 Nov 2026", text: "Diagnosis: Dengue fever with thrombocytopenia" }],
  nursing: [{ when: "27 Nov 2026 (Morning)", text: "Afebrile, taking orally" }],
  labs: [{ test: "CBP", when: "27 Nov 2026", results: "Platelets 48000 /cumm (low)" }],
  imaging: [],
  medicines: ["Paracetamol 650 mg · 1-1-1 · 5 days"],
  procedures: [],
};

test("every prompt is a draft for a clinician, forbids invention and explains the placeholders", () => {
  const prompts = [
    dischargePrompt(FACTS),
    icdPrompt({ diagnosis: "Dengue fever", candidates: [{ code: "A90", title: "Dengue fever [classical dengue]" }] }),
    tidyPrompt("pt c/o fevr since 3 dys", "nurse"),
    triagePrompt({ patient: "54-year-old female", complaint: "chest pain", arrivalMode: "Walk-in", vitals: null }),
    interactionPrompt({ patient: "54-year-old female", medicines: ["Amoxicillin 500 mg"], ruleFindings: ["Amoxicillin: Penicillin allergy"], allergies: ["Penicillin"] }),
    labExplainerPrompt({ patient: "54-year-old female", test: "CBP", results: [{ analyte: "Hb", value: "9.8", unit: "g/dL", range: "12-15", flag: "low" }] }, "ta"),
    claimPrompt({ patient: "54-year-old female", payer: "tpa payer", encounterType: "Inpatient stay", diagnosis: "Dengue", procedures: [], checklist: [{ item: "Final bill", met: false, detail: "Not final" }] }),
  ];
  for (const p of prompts) {
    expect(p.system).toContain("DRAFT");
    expect(p.system).toContain("Never invent");
    expect(p.system).toContain(PLACEHOLDER_NOTE);
    expect(p.maxTokens).toBeGreaterThanOrEqual(8000);
    expect(p.user.length).toBeGreaterThan(10);
  }
  const d = dischargePrompt(FACTS);
  for (const k of DISCHARGE_DRAFT_KEYS) expect(d.system).toContain(k);
  expect(d.user).toContain("Platelets 48000 /cumm (low)");
  expect(d.user).toContain("Dengue fever with thrombocytopenia");
  expect(d.user).toContain("## Imaging impressions\nNot recorded");
  expect(icdPrompt({ diagnosis: "x", candidates: [{ code: "A90", title: "Dengue" }] }).system).toContain("ONLY codes from the candidate list");
  expect(labExplainerPrompt({ patient: "p", test: "t", results: [] }, "ta").system).toContain("Tamil");
  expect(labExplainerPrompt({ patient: "p", test: "t", results: [] }, "en").system).not.toContain("Tamil");
  expect(interactionPrompt({ patient: "p", medicines: [], ruleFindings: [], allergies: [] }).system).toContain("NOT checked by the hospital's rules");
});

test("answers are read tolerantly and constrained: the draft's keys, three triage levels, numbers kept", () => {
  const fenced = 'Here is the draft:\n```json\n{"finalDiagnosis": "Dengue fever", "courseInHospital": "Improved", "bogus": "x", "diet": 3}\n```';
  expect(parseDischargeDraft(fenced)).toEqual({ finalDiagnosis: "Dengue fever", courseInHospital: "Improved" });
  expect(parseDischargeDraft("no json at all")).toBeNull();
  expect(extractJson('text {"a": "b } c"} more')).toEqual({ a: "b } c" });
  expect(parseTriage('{"level": "Amber", "reasons": ["chest pain"], "ask": ["ECG"]}')).toEqual({ level: "amber", reasons: ["chest pain"], ask: ["ECG"] });
  expect(parseTriage('{"level": "orange"}'), "a level the hospital does not use").toBeNull();
  expect(parseTriage("red")).toBeNull();
  expect(plainAnswer("Sure! Here is the tidied note:\n\nPatient afebrile.")).toBe("Patient afebrile.");
  expect(missingNumbers("BP 120/80, pulse 96", "BP 120/80, pulse normal")).toEqual(["96"]);
  expect(addedNumbers("pulse 96", "pulse 96, temp 98.6")).toEqual(["98.6"]);
  expect(missingNumbers("Hb 9.80", "Hb 9.8")).toEqual([]);
});

/* ── ICD constraint ─────────────────────────────────────────────────────── */

const MASTER = [
  { id: 1, code: "A90", title: "Dengue fever [classical dengue]" },
  { id: 2, code: "E11.9", title: "Type 2 diabetes mellitus without complications" },
  { id: 3, code: "I10", title: "Essential (primary) hypertension" },
  { id: 4, code: "J18", title: "Pneumonia, organism unspecified" },
];

test("ICD suggestions are only codes of the hospital's master: invented codes are dropped, one primary", () => {
  const raw = parseIcdSuggestions(
    '[{"code":"a90","type":"primary","reason":"dengue"},{"code":"Z99.99","type":"primary","reason":"made up"},{"code":"I10","type":"primary","reason":"htn"},{"code":"A90","type":"secondary"},{"code":"J18.9","type":"secondary","reason":"pneumonia"}]'
  );
  const { accepted, rejected } = constrainIcdSuggestions(raw, MASTER);
  expect(accepted.map((a) => [a.id, a.code, a.type])).toEqual([
    [1, "A90", "primary"],
    [3, "I10", "secondary"],
    [4, "J18", "secondary"],
  ]);
  expect(accepted[2].reason).toContain("J18.9 is not in the master");
  expect(rejected).toEqual(["Z99.99"]);
  expect(accepted.every((a) => MASTER.some((m) => m.id === a.id && m.title === a.title)), "titles are the master's own").toBe(true);
  expect(constrainIcdSuggestions(raw, []).accepted).toEqual([]);
  expect(parseIcdSuggestions('{"codes":[{"code":"I10"}]}')).toEqual([{ code: "I10", type: "primary", reason: "" }]);
  expect(parseIcdSuggestions("I think A90")).toEqual([]);
  expect(normaliseIcdCode(" e11 .9 ")).toBe("E11.9");
  expect(icdSearchTerms("Known case of Type 2 diabetes mellitus with hypertension, E11.9").codes).toEqual(["E11.9"]);
  expect(icdSearchTerms("Known case of Type 2 diabetes mellitus with hypertension").words).toEqual(["hypertension", "diabetes", "mellitus"]);
});

test("a suggestion ticks the code on the coding form's own address; the coder still saves", () => {
  expect(codingHrefWith("/mrd/7", { primary: null, secondaries: [] }, { id: 3, as: "primary" })).toBe("/mrd/7?primary=3");
  expect(codingHrefWith("/mrd/7", { primary: 3, secondaries: [4] }, { id: 1, as: "secondary" })).toBe("/mrd/7?primary=3&secondary=4&secondary=1");
  expect(codingHrefWith("/mrd/7", { primary: 3, secondaries: [1] }, { id: 1, as: "primary" }), "a code is never both").toBe("/mrd/7?primary=1");
});

/* ── Provider adapters (fake fetch, nothing leaves the test) ────────────── */

type Seen = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
function fakeFetch(reply: { ok?: boolean; status?: number; json: unknown } | "hang" | "throw", seen: Seen[] = []): FetchLike {
  return async (url, init) => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    if (reply === "throw") throw new TypeError("fetch failed");
    if (reply === "hang") return new Promise(() => undefined);
    return { ok: reply.ok ?? true, status: reply.status ?? 200, json: async () => reply.json };
  };
}

test("the local adapter posts an OpenAI-compatible chat completion to the hospital server", async () => {
  expect(chatCompletionsUrl("http://127.0.0.1:11434")).toBe("http://127.0.0.1:11434/v1/chat/completions");
  expect(chatCompletionsUrl("http://127.0.0.1:8080/v1/")).toBe("http://127.0.0.1:8080/v1/chat/completions");
  const seen: Seen[] = [];
  const p = localProvider({ url: "http://127.0.0.1:11434", model: "llama3.1:8b", apiKey: "tok" }, fakeFetch({ json: { choices: [{ message: { content: " Tidy note. " } }] } }, seen));
  expect(await p.complete({ system: "S", user: "U", maxTokens: 100 })).toEqual({ ok: true, text: "Tidy note.", model: "llama3.1:8b" });
  expect(seen[0].url).toBe("http://127.0.0.1:11434/v1/chat/completions");
  expect(seen[0].headers.authorization).toBe("Bearer tok");
  expect(seen[0].body).toMatchObject({ model: "llama3.1:8b", stream: false, max_tokens: 100, messages: [{ role: "system", content: "S" }, { role: "user", content: "U" }] });
  expect(await localProvider({ url: "http://x", model: "m", apiKey: null }, fakeFetch({ json: { choices: [] } })).complete({ system: "", user: "", maxTokens: 1 })).toEqual({ ok: false, error: "bad_response" });
  expect(await localProvider({ url: "http://x", model: "m", apiKey: null }, fakeFetch({ ok: false, status: 500, json: {} })).complete({ system: "", user: "", maxTokens: 1 })).toMatchObject({ ok: false, error: "http", status: 500 });
  expect(await localProvider({ url: "http://x", model: "m", apiKey: null }, fakeFetch("throw")).complete({ system: "", user: "", maxTokens: 1 })).toEqual({ ok: false, error: "network" });
});

test("the Anthropic adapter calls the Messages API over fetch, checks the stop reason, and never sends sampling parameters", async () => {
  const seen: Seen[] = [];
  const ok = anthropicProvider(
    { apiKey: "test-key", model: "claude-opus-5-5" },
    fakeFetch({ json: { model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Draft." }] } }, seen)
  );
  expect(await ok.complete({ system: "S", user: "U", maxTokens: 8000, effort: "low" })).toEqual({ ok: true, text: "Draft.", model: "claude-opus-5-5" });
  expect(seen[0].url).toBe(ANTHROPIC_URL);
  expect(seen[0].headers["x-api-key"]).toBe("test-key");
  expect(seen[0].headers["anthropic-version"]).toBe(ANTHROPIC_VERSION);
  expect(seen[0].body).toMatchObject({ model: "claude-opus-5-5", max_tokens: 8000, system: "S", messages: [{ role: "user", content: "U" }], output_config: { effort: "low" } });
  for (const k of ["temperature", "top_p", "top_k", "thinking"]) expect(seen[0].body, k).not.toHaveProperty(k);
  const refused = anthropicProvider({ apiKey: "k", model: "claude-opus-5-5" }, fakeFetch({ json: { stop_reason: "refusal", content: [{ type: "text", text: "partial" }] } }));
  expect(await refused.complete({ system: "", user: "", maxTokens: 1 })).toEqual({ ok: false, error: "refused" });
  const empty = anthropicProvider({ apiKey: "k", model: "claude-opus-5-5" }, fakeFetch({ json: { stop_reason: "end_turn", content: [] } }));
  expect(await empty.complete({ system: "", user: "", maxTokens: 1 })).toEqual({ ok: false, error: "empty" });
});

test("a request that takes too long is cut off and reported as unavailable; off means no provider", async () => {
  const slow = localProvider({ url: "http://127.0.0.1", model: "m", apiKey: null }, fakeFetch("hang"));
  const started = Date.now();
  expect(await completeWithTimeout(slow, { system: "", user: "", maxTokens: 1 }, 50)).toEqual({ ok: false, error: "timeout" });
  expect(Date.now() - started).toBeLessThan(2000);
  expect(providerFor(aiConfigFrom({}, null), fakeFetch("throw"))).toBeNull();
  expect(providerFor(aiConfigFrom({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k" }, { allowOnlinePatientData: false }), fakeFetch("throw")), "no consent, no adapter").toBeNull();
});

/* ── Role gating ────────────────────────────────────────────────────────── */

test("each assistant opens to exactly its action's roles; the administrator is refused every one", () => {
  const expected: Record<string, Role[]> = {
    discharge_summary: ["doctor"],
    icd_coding: ["doctor", "mrd"],
    note_tidy: ["doctor", "nurse"],
    triage: ["nurse"],
    interactions: ["doctor", "pharmacy"],
    lab_explainer: ["doctor", "lab"],
    claim_check: ["insurance"],
  };
  expect(AI_FEATURE_KEYS.sort()).toEqual(Object.keys(expected).sort());
  for (const f of AI_FEATURE_KEYS) {
    for (const role of ROLES) expect(aiFeatureAllowed(role, f), `${role} ${f}`).toBe(expected[f].includes(role));
    expect(aiFeatureAllowed("admin", f), `admin ${f}`).toBe(false);
    expect(ADMIN_REFUSED.has(AI_FEATURES[f].action)).toBe(true);
  }
  expect(aiFeatureAllowed(null, "triage")).toBe(false);
  expect([...AI_ASSIST_ACTIONS]).toContain("recordAiOutcome");
  expect(ACTION_ROLES.saveAiSettings).toEqual(["admin"]);
  expect(canAct("admin", "saveAiSettings")).toBe(true);
  for (const role of ROLES.filter((r) => r !== "admin")) expect(canAct(role, "saveAiSettings"), role).toBe(false);
  // The settings page is a Masters section: the administrator's alone.
  for (const role of ROLES) expect(canAccess(role, "/masters/ai"), role).toBe(role === "admin");
});

test("every AI action starts with its role check, names itself when refused to the administrator, and writes no clinical record", () => {
  const src = read("src/app/actions/ai.ts");
  const lines = src.split(/\r?\n/);
  const fns = lines.flatMap((l, i) => {
    const m = /^export async function (\w+)\(.*\{$/.exec(l);
    return m ? [{ name: m[1], first: lines[i + 1].trim() }] : [];
  });
  expect(fns.map((f) => f.name).sort()).toEqual([...AI_ASSIST_ACTIONS, "saveAiSettings"].sort());
  for (const f of fns) {
    const roles = (ACTION_ROLES as Record<string, readonly string[]>)[f.name];
    const list = `[${roles.map((r) => `"${r}"`).join(", ")}]`;
    const expected = ADMIN_REFUSED.has(f.name as never) ? `await authorize(${list}, "${f.name}");` : `await authorize(${list});`;
    expect(f.first, f.name).toContain(expected);
  }
  // The only tables written: the audit row (in runAi), the outcome, the settings and the security event.
  expect(src).not.toMatch(/\b(insert|update)\((?!aiSetting\b)/);
  const server = read("src/lib/ai/server.ts");
  expect([...server.matchAll(/\.(insert|update)\((\w+)\)/g)].map((m) => m[2]).sort()).toEqual(["aiSuggestion", "aiSuggestion"]);
});

test("every screen that shows an assistant asks aiOffered first, and every request goes through runAi", () => {
  const pages = [
    ["src/app/(app)/summaries/[admissionId]/page.tsx", ["discharge_summary", "icd_coding"]],
    ["src/app/(app)/mrd/[encounterId]/page.tsx", ["icd_coding"]],
    ["src/app/(app)/doctor/consult/[encounterId]/page.tsx", ["note_tidy", "interactions"]],
    ["src/app/(app)/nurse/inpatients/[admissionId]/page.tsx", ["note_tidy"]],
    ["src/app/(app)/emergency/new/page.tsx", ["triage"]],
    ["src/app/(app)/pharmacy/[encounterId]/page.tsx", ["interactions"]],
    ["src/app/(app)/lab/results/[labOrderId]/page.tsx", ["lab_explainer"]],
    ["src/app/(app)/insurance/claims/[encounterId]/page.tsx", ["claim_check"]],
  ] as const;
  const covered = new Set<string>();
  for (const [file, features] of pages) {
    const text = read(file);
    for (const f of features) {
      expect(text, `${file} asks aiOffered for ${f}`).toContain(`aiOffered(user${file.includes("/lab/") ? "?" : ""}.role, "${f}")`);
      covered.add(f);
    }
  }
  expect([...covered].sort(), "every assistant has a screen").toEqual([...AI_FEATURE_KEYS].sort());
  const actions = read("src/app/actions/ai.ts");
  expect(actions).not.toContain("providerFor(");
  expect(actions).not.toContain("fetch(");
  expect((actions.match(/await runAi\(/g) ?? []).length).toBe(7);
});

/* ── Claim checklist ────────────────────────────────────────────────────── */

test("the claim checklist is decided by rules from the record", () => {
  const base: ClaimPackFacts = {
    encounterType: "ipd",
    payerType: "tpa",
    hasPayer: true,
    billFinal: true,
    billNumber: null,
    preauthStatus: "approved",
    dischargeSummaryStatus: "signed",
    ended: true,
    icdCoded: true,
    labOrdered: 2,
    labReleased: 2,
    imagingOrdered: 0,
    imagingReported: 0,
    consentOnRecord: true,
  };
  expect(checklistGaps(claimChecklist(base))).toBe(0);
  const gaps = claimChecklist({ ...base, preauthStatus: null, dischargeSummaryStatus: "draft", icdCoded: false, labReleased: 1 });
  expect(gaps.filter((g) => !g.met).map((g) => g.key)).toEqual(["preauth", "discharge", "icd", "lab"]);
  const opd = claimChecklist({ ...base, encounterType: "opd" });
  expect(opd.map((i) => i.key)).not.toContain("discharge");
  expect(claimChecklist({ ...base, payerType: "cash" }).find((i) => i.key === "payer")?.met).toBe(false);
});

/* ── The tables (0035_ai_assistants) ────────────────────────────────────── */

test("the audit and settings tables: declared in schema.ts, migrated by 0035 with CHECKs, indexes, RLS and REVOKEs, holding no identifier", () => {
  expect(getTableName(schema.aiSuggestion)).toBe("ai_suggestion");
  expect(getTableName(schema.aiSetting)).toBe("ai_setting");
  const cols = Object.values(getTableColumns(schema.aiSuggestion)).map((c) => c.name);
  for (const forbidden of ["name", "uhid", "phone", "address", "aadhaar", "prompt", "input"]) expect(cols, forbidden).not.toContain(forbidden);
  expect(cols).toEqual(expect.arrayContaining(["requested_by", "feature", "provider", "model", "input_hash", "output", "outcome", "patient_id", "encounter_id"]));
  const sql = read("drizzle/0035_ai_assistants.sql");
  for (const t of ["ai_setting", "ai_suggestion"]) {
    expect(sql).toContain(`CREATE TABLE IF NOT EXISTS "${t}"`);
    expect(sql).toContain(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;`);
    expect(sql).toContain(`REVOKE ALL ON TABLE "${t}" FROM anon, authenticated;`);
  }
  expect(sql).toContain(`REVOKE ALL ON SEQUENCE "ai_suggestion_id_seq" FROM anon, authenticated;`);
  expect(sql).not.toMatch(/\bGRANT\b/);
  expect(sql).toContain(`CHECK ("id" = 1)`);
  // The feature CHECK, the schema enum and the assistants are one list.
  const check = /"ai_suggestion_feature_check" CHECK \("feature" IN \(([^)]*)\)\)/.exec(sql)?.[1] ?? "";
  expect([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual([...AI_FEATURE_KEYS].sort());
  expect([...schema.aiSuggestion.feature.enumValues].sort()).toEqual([...AI_FEATURE_KEYS].sort());
  expect((sql.match(/CREATE INDEX IF NOT EXISTS/g) ?? []).length).toBe(4);
  expect((sql.match(/CONSTRAINT "\w+_check" CHECK \(/g) ?? []).length).toBe(11);
});

test("0035 has a rollback, and Reset Demo wipes both tables before what they point at", () => {
  const down = read("drizzle/rollback/0035_ai_assistants.down.sql");
  expect(down).toContain('DROP TABLE IF EXISTS "ai_suggestion";');
  expect(down).toContain('DROP TABLE IF EXISTS "ai_setting";');
  expect(down).toMatch(/DATA LOSS/);
  const boot = read("src/lib/db/bootstrap.ts").replace(/\r\n/g, "\n");
  const block = boot.slice(boot.indexOf("export const WIPE_ORDER = ["), boot.indexOf("] as const;"));
  const at = (name: string) => block.search(new RegExp(`\\bs\\.${name},`));
  for (const t of ["aiSuggestion", "aiSetting"]) expect(at(t), `${t} in WIPE_ORDER`).toBeGreaterThan(-1);
  for (const parent of ["patient", "encounter", "appUser"]) {
    expect(at(parent), `${parent} in WIPE_ORDER`).toBeGreaterThan(-1);
    expect(at("aiSuggestion")).toBeLessThan(at(parent));
  }
  expect(at("aiSetting")).toBeLessThan(at("appUser"));
  expect(fs.existsSync(path.join(process.cwd(), "drizzle-draft"))).toBe(false);
});
