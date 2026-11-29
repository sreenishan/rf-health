import "server-only";
import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { aiSetting, aiSuggestion, db, first, one } from "@/lib/db";
import { aiConfigFrom, aiEnvOf, type AiConfig, type AiSettings } from "@/lib/ai/config";
import { deidentify, identifierLeaks, type PatientIdentifiers } from "@/lib/ai/deidentify";
import { aiFeatureAllowed, AI_UNAVAILABLE, type AiFeature, type AiOutcome } from "@/lib/ai/features";
import { chatErrorText, completeWithTimeout, providerFor, type FetchLike } from "@/lib/ai/provider";
import type { BuiltPrompt } from "@/lib/ai/prompts";

/**
 * The AI assistants' server side: the settings, whether an assistant is
 * offered, and the one path every request takes (`runAi`):
 *
 *  1. the provider in force (aiConfigFrom: off unless configured; online only
 *     with the administrator's consent read from ai_setting);
 *  2. the prompt de-identified (every request, local or online), and for the
 *     online provider a last check that no known identifier is left
 *     (`identifierLeaks`), refusing to send otherwise;
 *  3. one request, with a timeout;
 *  4. one ai_suggestion row (audit: no prompt, no identifier), written BEFORE
 *     the answer is shown: an answer that cannot be logged is not shown.
 *
 * A missing table (before 0035_ai_assistants is applied) or any read error
 * means no consent and no audit: every assistant is off.
 */

/** The administrator's settings, or null when they cannot be read (fail closed). */
export async function readAiSettings(): Promise<AiSettings | null> {
  try {
    const row = await db.select({ allow: aiSetting.allowOnlinePatientData }).from(aiSetting).where(eq(aiSetting.id, 1)).then(first);
    return { allowOnlinePatientData: row?.allow === true };
  } catch {
    return null;
  }
}

/** The provider in force now. No database read at all while AI_PROVIDER is unset. */
export async function currentAiConfig(): Promise<AiConfig> {
  const env = aiEnvOf(process.env);
  if (!env.AI_PROVIDER?.trim()) return aiConfigFrom(env, null);
  // The local provider does not need the consent, but it needs the audit
  // table: read the settings anyway, and treat an unreadable table as off.
  const settings = await readAiSettings();
  const config = aiConfigFrom(env, settings);
  if (config.enabled && settings === null) return { enabled: false, provider: config.provider, reason: "AI is off: the AI tables are not set up yet." };
  return config;
}

/** Is this assistant offered to this role right now? (For screens: hide the entry point otherwise.) */
export async function aiOffered(role: string | null | undefined, feature: AiFeature): Promise<boolean> {
  if (!aiFeatureAllowed(role, feature)) return false;
  return (await currentAiConfig()).enabled;
}

export type AiRun = { ok: true; suggestionId: number; text: string; online: boolean } | { ok: false; message: string };

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * One request through the in-force provider, de-identified and logged.
 * `fetchImpl` is for the specs' injected fetch; the actions pass none.
 */
export async function runAi(args: {
  userId: number;
  feature: AiFeature;
  prompt: BuiltPrompt;
  identifiers: PatientIdentifiers;
  patientId?: number | null;
  encounterId?: number | null;
  fetchImpl?: FetchLike;
}): Promise<AiRun> {
  const config = await currentAiConfig();
  if (!config.enabled) return { ok: false, message: `${AI_UNAVAILABLE} ${config.reason}` };
  const provider = providerFor(config, args.fetchImpl ?? (fetch as unknown as FetchLike))!;

  const system = deidentify(args.prompt.system, args.identifiers);
  const user = deidentify(args.prompt.user, args.identifiers);
  const redactions = system.redactions + user.redactions;
  const inputHash = sha256(`${system.text}\n\n${user.text}`);
  const inputChars = system.text.length + user.text.length;
  const started = Date.now();

  const log = async (row: { status: "ok"; output: string } | { status: "failed"; error: string }) => {
    try {
      const inserted = await db
        .insert(aiSuggestion)
        .values({
          feature: args.feature,
          provider: config.provider,
          model: provider.model.slice(0, 200),
          requestedBy: args.userId,
          requestedAt: new Date(started),
          patientId: args.patientId ?? null,
          encounterId: args.encounterId ?? null,
          inputHash,
          inputChars,
          redactions,
          status: row.status,
          error: row.status === "failed" ? row.error : null,
          output: row.status === "ok" ? row.output : null,
          durationMs: Math.max(0, Date.now() - started),
        })
        .returning({ id: aiSuggestion.id })
        .then(one);
      return inserted.id;
    } catch {
      return null;
    }
  };

  if (config.online) {
    const leaks = identifierLeaks(`${system.text}\n${user.text}`, args.identifiers);
    if (leaks.length > 0) {
      await log({ status: "failed", error: "leak" });
      return { ok: false, message: `${AI_UNAVAILABLE} The record could not be de-identified safely (${leaks.join(", ")}), so nothing was sent.` };
    }
  }

  const result = await completeWithTimeout(
    provider,
    { system: system.text, user: user.text, maxTokens: args.prompt.maxTokens, effort: args.prompt.effort },
    config.timeoutMs
  );
  if (!result.ok) {
    await log({ status: "failed", error: result.error });
    return { ok: false, message: `${AI_UNAVAILABLE} ${chatErrorText(result.error)}` };
  }
  // The answer is de-identified too (a model may echo a placeholder's neighbour), and capped to the column's CHECK.
  const output = deidentify(result.text, args.identifiers).text.slice(0, 20_000);
  const id = await log({ status: "ok", output });
  if (id === null) return { ok: false, message: `${AI_UNAVAILABLE} The request could not be recorded for audit, so its answer is not shown.` };
  return { ok: true, suggestionId: id, text: output, online: config.online };
}

/** The asker's accept or reject of their own suggestion, once. False when it was not theirs, not ok, or already decided. */
export async function recordOutcome(userId: number, suggestionId: number, outcome: AiOutcome): Promise<boolean> {
  try {
    const rows = await db
      .update(aiSuggestion)
      .set({ outcome, outcomeAt: new Date() })
      .where(and(eq(aiSuggestion.id, suggestionId), eq(aiSuggestion.requestedBy, userId), eq(aiSuggestion.status, "ok"), isNull(aiSuggestion.outcome)))
      .returning({ id: aiSuggestion.id });
    return rows.length > 0;
  } catch {
    return false;
  }
}
