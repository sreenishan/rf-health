import type { AiConfig } from "@/lib/ai/config";

/**
 * The two provider adapters, over plain `fetch` (no SDK). Pure apart from the
 * injected fetch: the specs pass a fake one, so no request ever leaves a test.
 *
 * - local: any OpenAI-compatible server inside the hospital (Ollama,
 *   llama.cpp `llama-server`, vLLM, LM Studio): POST <AI_LOCAL_URL>/v1/chat/completions.
 * - anthropic: the Claude Messages API, POST https://api.anthropic.com/v1/messages.
 *
 * Neither throws: every failure comes back as `{ ok: false, error }`, and the
 * screens say "AI unavailable". A request that takes longer than the
 * configured timeout is aborted.
 */

export type ChatRequest = { system: string; user: string; maxTokens: number; effort?: "low" | "medium" };

export type ChatError = "timeout" | "network" | "http" | "refused" | "empty" | "bad_response";
export type ChatResult = { ok: true; text: string; model: string } | { ok: false; error: ChatError; status?: number };

export type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface AiProvider {
  kind: "local" | "anthropic";
  model: string;
  complete(req: ChatRequest, signal?: AbortSignal): Promise<ChatResult>;
}

export const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
export const ANTHROPIC_VERSION = "2026-10-21";
/** Models that take server-side refusal fallbacks (fallbacks: "default"). */
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-fable-5-2", "claude-fable-5-1", "claude-sonnet-5-5"]);
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** <base>/v1/chat/completions, whether or not the base already ends in /v1. */
export function chatCompletionsUrl(base: string): string {
  const b = base.replace(/\/+$/, "");
  if (/\/chat\/completions$/.test(b)) return b;
  return /\/v1$/.test(b) ? `${b}/chat/completions` : `${b}/v1/chat/completions`;
}

async function call(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal) {
  try {
    const res = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(body), signal });
    if (!res.ok) return { error: "http" as const, status: res.status };
    try {
      return { json: await res.json() };
    } catch {
      return { error: "bad_response" as const };
    }
  } catch (e) {
    const name = (e as { name?: string })?.name;
    return { error: name === "AbortError" || name === "TimeoutError" ? ("timeout" as const) : ("network" as const) };
  }
}

export function localProvider(cfg: { url: string; model: string; apiKey: string | null }, fetchImpl: FetchLike): AiProvider {
  return {
    kind: "local",
    model: cfg.model,
    async complete(req, signal) {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
      const r = await call(
        fetchImpl,
        chatCompletionsUrl(cfg.url),
        headers,
        {
          model: cfg.model,
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
          max_tokens: req.maxTokens,
          temperature: 0.2,
          stream: false,
        },
        signal
      );
      if ("error" in r) return { ok: false, error: r.error!, status: "status" in r ? r.status : undefined };
      const choice = (r.json as { choices?: { message?: { content?: unknown }; finish_reason?: string }[] })?.choices?.[0];
      if (!choice) return { ok: false, error: "bad_response" };
      if (choice.finish_reason === "content_filter") return { ok: false, error: "refused" };
      const text = typeof choice.message?.content === "string" ? choice.message.content.trim() : "";
      return text ? { ok: true, text, model: cfg.model } : { ok: false, error: "empty" };
    },
  };
}

export function anthropicProvider(cfg: { apiKey: string; model: string }, fetchImpl: FetchLike): AiProvider {
  return {
    kind: "anthropic",
    model: cfg.model,
    async complete(req, signal) {
      const fallbacks = FALLBACK_MODELS.has(cfg.model);
      const headers: Record<string, string> = {
        "content-type": "application/json",
        "x-api-key": cfg.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      };
      if (fallbacks) headers["anthropic-beta"] = FALLBACK_BETA;
      const body: Record<string, unknown> = {
        model: cfg.model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: [{ role: "user", content: req.user }],
      };
      if (req.effort) body.output_config = { effort: req.effort };
      if (fallbacks) body.fallbacks = "default";
      const r = await call(fetchImpl, ANTHROPIC_URL, headers, body, signal);
      if ("error" in r) return { ok: false, error: r.error!, status: "status" in r ? r.status : undefined };
      const msg = r.json as { stop_reason?: string; model?: string; content?: { type?: string; text?: unknown }[] };
      if (!msg || !Array.isArray(msg.content)) return { ok: false, error: "bad_response" };
      // Check the stop reason before reading the content: a refusal carries no usable answer.
      if (msg.stop_reason === "refusal") return { ok: false, error: "refused" };
      const text = msg.content
        .filter((b) => b?.type === "text" && typeof b.text === "string")
        .map((b) => b.text as string)
        .join("")
        .trim();
      return text ? { ok: true, text, model: typeof msg.model === "string" ? msg.model : cfg.model } : { ok: false, error: "empty" };
    },
  };
}

/** The adapter for an enabled configuration; null when AI is off. */
export function providerFor(config: AiConfig, fetchImpl: FetchLike): AiProvider | null {
  if (!config.enabled) return null;
  return config.provider === "local"
    ? localProvider({ url: config.url, model: config.model, apiKey: config.apiKey }, fetchImpl)
    : anthropicProvider({ apiKey: config.apiKey, model: config.model }, fetchImpl);
}

/** One request, aborted after `timeoutMs`. */
export async function completeWithTimeout(provider: AiProvider, req: ChatRequest, timeoutMs: number): Promise<ChatResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The race answers at the deadline even if the adapter ignores the abort.
  const deadline = new Promise<ChatResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, error: "timeout" });
    }, timeoutMs);
  });
  try {
    return await Promise.race([provider.complete(req, controller.signal), deadline]);
  } catch {
    return { ok: false, error: "network" };
  } finally {
    clearTimeout(timer);
  }
}

/** What the screens say for each failure (never the provider's own message, which may echo input). */
export function chatErrorText(error: ChatError): string {
  switch (error) {
    case "timeout":
      return "The AI model took too long to answer.";
    case "network":
      return "The AI model could not be reached.";
    case "http":
      return "The AI model refused the request.";
    case "refused":
      return "The AI model declined to answer this request.";
    case "empty":
    case "bad_response":
      return "The AI model gave no usable answer.";
  }
}
