# AI Assistants

Draft for owner review (AI assistants lane, branch `claude/ai`).

The assistants help clinical staff write and check, and never decide or save
anything on their own. Patient privacy comes first:

- **Off by default.** Nothing runs until the server's environment names a
  provider. With no `AI_PROVIDER`, no AI code path reads the database or
  makes a request, and the screens show no AI button.
- **Local first.** The recommended setup is a model running on a hospital
  machine, so patient data never leaves the hospital.
- **Online only with consent.** The online provider (Anthropic) also needs the
  administrator's explicit setting, *Masters > AI Assistants > Allow
  de-identified patient data to be sent to the online model*, with a
  confirmation box. It is off until someone turns it on, and turning it on or
  off is recorded in the Audit Log (security events, "AI settings changed").
- **De-identified, always.** Before any request (local or online) the server
  removes the patient's name, UHID, phone numbers, Aadhaar number, address,
  e-mail addresses, the attendant's name and phone, and any long digit run.
  The model sees age (90 and over as a band), sex and clinical content only.
  For the online model a last check refuses to send if any known identifier
  is still found. Dates of care are kept (they are clinically needed).
- **Drafts only.** Every answer is shown as a draft. It goes into a form only
  when the clinician clicks Insert, Add, Use or Replace, and it is saved only
  by that form's existing button (Save Draft, Sign, Save Coding, Save Note,
  Register). Nothing is written to the clinical record by an assistant.
- **Audited.** Every request writes one `ai_suggestion` row: who asked, which
  assistant, provider and model, internal patient and encounter ids, a
  SHA-256 of the de-identified prompt (never the prompt), how many
  identifiers were removed, the de-identified answer, duration, failures, and
  whether the clinician used or discarded it. If that row cannot be written
  the answer is not shown.
- **Timeouts and graceful failure.** A request is cut off after
  `AI_TIMEOUT_MS` (default 45 seconds, clamped to 5 to 120). Any failure shows
  "AI assistance is unavailable right now. Carry on without it." The screens
  work exactly as before without AI.
- **Not for the administrator.** The administrator manages the setting but
  cannot use the assistants (drafting clinical content is clinical work,
  D-09).

## The assistants

| Assistant | Who | Where | Status |
|---|---|---|---|
| a. Discharge summary draft | Doctor | Discharge Summary, inside the draft form | Done. Drafts each section from the stay's notes, nursing notes, released lab results, imaging impressions, medicines and procedures. Insert puts a section into its field; the doctor edits and saves with **Save Draft** (the existing `saveDischargeSummaryDraft`), then signs as before. |
| b. ICD-10 coding helper | Medical records, doctor | ICD-10 Coding (MRD); Discharge Summary draft form | Done. Codes come only from the hospital's ICD-10 master: the server offers the model the master's codes matching the diagnosis words, and drops any answer not in the master (falling back to its three-character category when the master has it). On the coding screen, Use as Primary / Add as Secondary ticks the code on the existing form; the coder saves. On the summary, Add appends the code to Final Diagnosis. |
| c. Clinical note tidy-up | Doctor, nurse | Consultation note (unsigned); ward chart's Chart an Observation | Done. Spelling, grammar and layout only. Warns when a number was lost or added. Replace puts the tidied text into the field; the clinician signs or saves as before. |
| d. Triage helper | Nurse | Casualty intake (Triage panel) | Thinner, working. Suggests red, amber or green from complaint, age, sex and arrival mode, with reasons and what to check. Choose selects that level on the form; the nurse can change it and registers as before. No vitals yet (none exist before the arrival is registered). |
| e. Drug allergy and interaction explainer | Doctor, pharmacy | Consultation (under the prescription); Pharmacy dispensing | Thinner, working. The hospital's own allergy rules (`matchAllergies`) find the warnings; the model only explains them. Drug-drug interaction notes are labelled as not checked by the hospital's rules, to verify in a drug reference. Read and copy only. |
| f. Lab report explainer for patients | Doctor, laboratory | Lab result screen, once released | Thinner, working. English or Tamil. Read and copy only; not saved on the report and not printed. |
| g. Ask the records | | | Design only (below). Not built. |
| h. Claim pack checker | Insurance | Claim screen, before a claim is raised | Thinner, working. A rule checklist (payer, final bill, pre-authorisation, signed discharge summary, discharged, ICD coding, lab and imaging reports, general consent) and an AI review of what is missing or likely to be queried. Read and copy only. |

## Running a local model offline on a hospital PC

Any server that speaks the OpenAI-compatible `/v1/chat/completions` API works
(Ollama, llama.cpp `llama-server`, vLLM, LM Studio). Ollama is the simplest.

### Hardware guidance

| Machine | Model size | Experience |
|---|---|---|
| CPU only, 16 GB RAM | 3B to 4B, 4-bit (e.g. `llama3.2:3b`, `qwen2.5:3b`, `gemma3:4b`) | Tidy-up and triage in 10 to 40 seconds; discharge drafts slow and weaker. Raise `AI_TIMEOUT_MS` to 120000. |
| CPU only, 32 GB RAM | 7B to 8B, 4-bit (`llama3.1:8b`, `qwen2.5:7b`) | Usable for tidy-up, triage, ICD; discharge drafts 1 to 2 minutes. |
| NVIDIA GPU, 8 to 12 GB VRAM (RTX 3060 / 4060 class) | 7B to 8B, 4-bit | Recommended minimum: most answers in 5 to 20 seconds. |
| NVIDIA GPU, 16 to 24 GB VRAM (RTX 4080 / 4090, A4000 / A5000) | 12B to 14B (`gemma3:12b`, `qwen2.5:14b`), or larger quantised | Recommended: better discharge drafts and Tamil. |
| Server GPU, 48 GB+ | 27B to 70B, quantised (vLLM) | Best quality; serves a whole hospital. |

Use an SSD with 20 GB free per model. Keep the machine on the hospital LAN,
not exposed to the internet. Smaller models write Tamil less well: check the
lab explainer's Tamil output with a Tamil-speaking clinician before relying on
it.

### Ollama example

1. Install Ollama on the hospital PC (ollama.com). On Windows it runs as a
   background service on port 11434.
2. Download a model once (needs internet once; afterwards everything runs
   offline):

   ```
   ollama pull llama3.1:8b
   ```

3. If the HMS server runs on the same PC, Ollama is already reachable at
   `http://127.0.0.1:11434`. If the HMS server runs on another hospital
   machine, make Ollama listen on the LAN (set the `OLLAMA_HOST` environment
   variable to `0.0.0.0` on the Ollama PC and restart it) and allow port 11434
   from the HMS server only in the Windows firewall.
4. Set on the HMS server (names only; put the values in the server's
   environment, never in the code):

   ```
   AI_PROVIDER=local
   AI_LOCAL_URL=http://127.0.0.1:11434     (or http://<ollama-pc-lan-ip>:11434)
   AI_LOCAL_MODEL=llama3.1:8b
   AI_TIMEOUT_MS=90000                     (optional)
   ```

5. Restart the HMS server and apply migration `0035_ai_assistants`
   (`npm run db:migrate`). Masters > AI Assistants shows
   "On · Local model ...".

`AI_LOCAL_URL` must be a hospital address: loopback, a private IP range
(10.x, 172.16-31.x, 192.168.x), or a `.local` / `.lan` / single-word name.
A public address is refused, so a "local" setting can never send data to an
internet service by mistake. Set `AI_LOCAL_API_KEY` only if your server asks
for a bearer token.

A local model on a hospital PC cannot be reached from a cloud deployment
(Vercel). For the public demo or a cloud deployment, AI stays off unless the
online provider is enabled.

## Enabling online AI (Anthropic)

1. Get an API key from the Anthropic Console under the hospital's account,
   and review the provider's data terms with the hospital (data processing,
   retention, location).
2. Set on the server: `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY=<key>`, and
   optionally `AI_ONLINE_MODEL` (default `claude-opus-5-5`) and
   `AI_TIMEOUT_MS`. Restart or redeploy.
3. As the administrator, open Masters > AI Assistants, tick "Allow
   de-identified patient data to be sent to the online model" and the
   confirmation, and Save. Until then online AI stays off.
4. To stop at once: untick and Save (no restart needed), or unset
   `AI_PROVIDER`.

Requests go to `https://api.anthropic.com/v1/messages` over `fetch` (no SDK),
with server-side refusal fallbacks enabled for the models that support them.
The setting is locked on the public demo.

## g. "Ask the records" (design only, not built)

A read-only question box on a patient's record ("When was the last
creatinine, and what was it?", "Has this patient had a reaction to
ceftriaxone?"). Not built because answering over a whole record needs strict
access scoping first.

**Access scoping (the hard part).**

- The question is asked from one patient's record, by a signed-in role, and
  only that patient's data is ever read: the server builds the context, never
  the model. No cross-patient search, no free-text query of the database, no
  tool that lets the model choose what to read.
- The context is assembled from the same readers the record's tabs use, and
  only the parts that role may already see on screen: billing sees no
  clinical tabs (`RECORD_CLINICAL_TAB_ROLES`), allergies only for
  `CLINICAL_FLAG_ROLES`, consents per `consentTabSections`, valuables per
  `VALUABLES_VIEW_ROLES`, no Aadhaar ever, no bills for clinical roles, no
  payroll or staff data. A role-to-sections map would be written once, pure,
  and covered by a spec as the access matrix covers screens.
- Released results only (as prints), signed notes plus clearly-marked
  unsigned ones, and corrections shown with their amendment marker.
- The administrator is refused (D-09), as with every assistant.

**Answer rules.** Every answer cites the record items it used (note, result,
order, with date), shown as links to the record's own screens; an answer with
no citation is not shown. "Not on the record" is a valid answer. No advice, no
diagnosis, no dosing.

**Privacy and audit.** De-identified as every request is; logged in
`ai_suggestion` with a new feature value (`records_qa`), plus which record
sections were sent (names, not content). A rate limit per login (for example
30 questions an hour) to stop bulk extraction. Questions are never stored in
clear (hash only), since a question can carry identifiers.

**Size.** A long stay exceeds a small local model's context: summarise per
section first (cached per record version) or restrict to the last N days, and
say so in the answer.

**Needs the owner first:** which roles get it, the role-to-sections map, the
rate limit, and whether questions may be stored.

## Environment variables (names only)

| Name | Needed for | Notes |
|---|---|---|
| `AI_PROVIDER` | Any AI | `local` or `anthropic`. Unset: everything off. |
| `AI_LOCAL_URL` | local | OpenAI-compatible server inside the hospital. |
| `AI_LOCAL_MODEL` | local | The model name that server serves. |
| `AI_LOCAL_API_KEY` | local, optional | Bearer token, if the server wants one. |
| `ANTHROPIC_API_KEY` | anthropic | Plus the administrator's consent in Masters. |
| `AI_ONLINE_MODEL` | anthropic, optional | Default `claude-opus-5-5`. |
| `AI_TIMEOUT_MS` | optional | Default 45000, clamped 5000 to 120000. |

## Tables (migration 0035_ai_assistants)

Two tables, declared at the end of `src/lib/db/schema.ts`; the CHECKs, the
indexes, RLS and the REVOKEs are in `drizzle/0035_ai_assistants.sql`:

- `ai_setting`: one row (id 1), the administrator's consent that
  de-identified patient data may leave the hospital for the online model. No
  row reads as "not allowed".
- `ai_suggestion`: the audit log of every AI request (who, which assistant,
  provider and model, internal patient and encounter ids, a SHA-256 of the
  de-identified prompt, the de-identified answer, duration, and the
  clinician's accept or reject). Never the prompt and no direct identifier.

Until 0035 is applied every assistant stays off: the server treats a missing
table (SQLSTATE 42P01) as "no consent" and "cannot audit", and sends nothing.
Both tables are in Reset Demo's `WIPE_ORDER` (`src/lib/db/bootstrap.ts`), so
Reset Demo also clears the online-AI consent. The rollback
(`drizzle/rollback/0035_ai_assistants.down.sql`, by hand only) loses the AI
audit log and the consent.

## Code map

- `src/lib/ai/config.ts`: which provider is on (pure).
- `src/lib/ai/deidentify.ts`: identifier removal and the leak check (pure).
- `src/lib/ai/prompts.ts`: one prompt builder and answer parser per assistant (pure).
- `src/lib/ai/icd.ts`, `src/lib/ai/claim.ts`: the ICD master constraint and the claim checklist (pure).
- `src/lib/ai/provider.ts`: the local and Anthropic adapters over injected `fetch`, with the timeout (pure).
- `src/lib/ai/server.ts`: settings, `aiOffered`, and `runAi` (the one request path: de-identify, send, log).
- `src/lib/ai/context.ts`: what each assistant reads from the record.
- `src/app/actions/ai.ts`: the server actions (each starts with `authorize`).
- `src/components/ai-assist.tsx`: the entry points on the screens.
- `src/app/(app)/masters/ai/page.tsx`: Masters > AI Assistants.
- `drizzle/0035_ai_assistants.sql`: the two tables (see Tables below); rollback in `drizzle/rollback/0035_ai_assistants.down.sql`.
- `tests/ai-rules.spec.ts`: the pure rules.
