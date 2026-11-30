/**
 * AI assistants: which provider (if any) is switched on. Pure: no database and
 * no server-only imports, so the pure specs check every rule here.
 *
 * PATIENT PRIVACY. Everything is OFF by default. A provider is on only when
 * its environment variables are present (names only; values are never shown,
 * logged or committed):
 *
 *   AI_PROVIDER        "local" or "anthropic". Unset (or anything else): off.
 *   AI_LOCAL_URL       local: an OpenAI-compatible server inside the hospital
 *                      (Ollama, llama.cpp server, vLLM), e.g. http://127.0.0.1:11434
 *   AI_LOCAL_MODEL     local: the model name that server serves.
 *   AI_LOCAL_API_KEY   local, optional: a bearer token if the server wants one.
 *   ANTHROPIC_API_KEY  anthropic: the API key.
 *   AI_ONLINE_MODEL    anthropic, optional: the model id (default DEFAULT_ONLINE_MODEL).
 *   AI_TIMEOUT_MS      optional: how long one request may take (clamped).
 *
 * A local provider must point at a private address (loopback, a private IPv4
 * range, a .local / .lan / .internal / .home.arpa name, or a single-label
 * host): a "local" URL on the public internet would send patient data out
 * of the hospital without the administrator's consent, so it is refused.
 *
 * The online provider (Anthropic) ALSO needs the administrator's explicit
 * setting that patient data may leave the hospital (`allowOnlinePatientData`,
 * stored in `ai_setting`). Without it, or when that setting cannot be read,
 * online AI stays off. Every request, local or online, is de-identified first
 * (@/lib/ai/deidentify).
 */

export const AI_PROVIDERS = ["local", "anthropic"] as const;
export type AiProviderKind = (typeof AI_PROVIDERS)[number];

/** The online model when AI_ONLINE_MODEL is not set. */
export const DEFAULT_ONLINE_MODEL = "claude-opus-5-5";

export const DEFAULT_TIMEOUT_MS = 45_000;
export const MIN_TIMEOUT_MS = 5_000;
export const MAX_TIMEOUT_MS = 120_000;

/** The environment variable names the assistants read. Names only. */
export const AI_ENV_NAMES = [
  "AI_PROVIDER",
  "AI_LOCAL_URL",
  "AI_LOCAL_MODEL",
  "AI_LOCAL_API_KEY",
  "ANTHROPIC_API_KEY",
  "AI_ONLINE_MODEL",
  "AI_TIMEOUT_MS",
] as const;
export type AiEnvName = (typeof AI_ENV_NAMES)[number];
export type AiEnv = Partial<Record<AiEnvName, string | undefined>>;

/** The administrator's settings (`ai_setting`); null when they cannot be read (table missing). */
export type AiSettings = { allowOnlinePatientData: boolean };

export type AiConfig =
  | { enabled: false; provider: AiProviderKind | null; reason: string }
  | {
      enabled: true;
      provider: "local";
      url: string;
      model: string;
      apiKey: string | null;
      timeoutMs: number;
      online: false;
    }
  | {
      enabled: true;
      provider: "anthropic";
      apiKey: string;
      model: string;
      timeoutMs: number;
      online: true;
    };

const clean = (v: string | undefined): string => (v ?? "").trim();

/** AI_TIMEOUT_MS as a number of milliseconds, within MIN..MAX; the default when unset or not a number. */
export function timeoutFrom(value: string | undefined): number {
  const n = Number(clean(value));
  if (!clean(value) || !Number.isFinite(n)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(n)));
}

/**
 * Is this host inside the hospital? Loopback, the private IPv4 ranges
 * (10/8, 172.16/12, 192.168/16, 169.254/16 link-local), IPv6 loopback and
 * unique-local (fc00::/7), and names that only resolve on a local network.
 */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h === "::1") return true;
  if (/^f[cd][0-9a-f]{2}:/.test(h)) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (v4.slice(1).some((p) => Number(p) > 255)) return false;
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (/\.(local|lan|internal|home\.arpa|intranet)$/.test(h)) return true;
  // A single-label name ("ai-server") resolves only on the local network.
  return /^[a-z0-9-]+$/.test(h);
}

/** The local server's base URL, or why it cannot be used. */
export function localUrlProblem(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "AI_LOCAL_URL is not a valid URL.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "AI_LOCAL_URL must start with http:// or https://.";
  if (url.username || url.password) return "AI_LOCAL_URL must not carry a user name or password; use AI_LOCAL_API_KEY.";
  if (!isPrivateHost(url.hostname))
    return "AI_LOCAL_URL points outside the hospital network. A local model must run on a hospital machine; online AI is the anthropic provider, which needs the administrator's consent.";
  return null;
}

/**
 * The provider in force for this environment and these settings. Off unless
 * every variable it needs is present; the online provider also needs
 * `settings.allowOnlinePatientData === true`.
 */
export function aiConfigFrom(env: AiEnv, settings: AiSettings | null): AiConfig {
  const provider = clean(env.AI_PROVIDER).toLowerCase();
  if (!provider) return { enabled: false, provider: null, reason: "AI assistants are off: AI_PROVIDER is not set." };
  const timeoutMs = timeoutFrom(env.AI_TIMEOUT_MS);

  if (provider === "local") {
    const url = clean(env.AI_LOCAL_URL);
    const model = clean(env.AI_LOCAL_MODEL);
    if (!url || !model)
      return { enabled: false, provider: "local", reason: "The local model is not configured: AI_LOCAL_URL and AI_LOCAL_MODEL are both needed." };
    const problem = localUrlProblem(url);
    if (problem) return { enabled: false, provider: "local", reason: problem };
    return { enabled: true, provider: "local", url: url.replace(/\/+$/, ""), model, apiKey: clean(env.AI_LOCAL_API_KEY) || null, timeoutMs, online: false };
  }

  if (provider === "anthropic") {
    const apiKey = clean(env.ANTHROPIC_API_KEY);
    if (!apiKey) return { enabled: false, provider: "anthropic", reason: "Online AI is not configured: ANTHROPIC_API_KEY is not set." };
    if (!settings)
      return { enabled: false, provider: "anthropic", reason: "Online AI is off: the AI settings table is not set up yet, so the administrator's consent cannot be read." };
    if (settings.allowOnlinePatientData !== true)
      return {
        enabled: false,
        provider: "anthropic",
        reason: "Online AI is off: the administrator has not allowed de-identified patient data to leave the hospital (Masters, AI Assistants).",
      };
    return { enabled: true, provider: "anthropic", apiKey, model: clean(env.AI_ONLINE_MODEL) || DEFAULT_ONLINE_MODEL, timeoutMs, online: true };
  }

  return { enabled: false, provider: null, reason: `AI assistants are off: AI_PROVIDER must be "local" or "anthropic".` };
}

/** One line of the administrator's read-only status: a name and what is set, never a secret's value. */
export type AiStatusLine = { label: string; value: string };

/** The provider configuration as the AI Assistants page shows it: which variables are set, never their values (except the model and the local server's address). */
export function aiStatusLines(env: AiEnv): AiStatusLine[] {
  const set = (n: AiEnvName) => (clean(env[n]) ? "Set" : "Not set");
  const provider = clean(env.AI_PROVIDER).toLowerCase();
  const lines: AiStatusLine[] = [{ label: "AI_PROVIDER", value: provider || "Not set (AI off)" }];
  if (provider === "local" || !provider) {
    let host = "Not set";
    if (clean(env.AI_LOCAL_URL)) {
      try {
        const u = new URL(clean(env.AI_LOCAL_URL));
        host = `${u.protocol}//${u.host}`;
      } catch {
        host = "Set, but not a valid URL";
      }
    }
    lines.push({ label: "AI_LOCAL_URL", value: host });
    lines.push({ label: "AI_LOCAL_MODEL", value: clean(env.AI_LOCAL_MODEL) || "Not set" });
    lines.push({ label: "AI_LOCAL_API_KEY", value: set("AI_LOCAL_API_KEY") });
  }
  if (provider === "anthropic" || !provider) {
    lines.push({ label: "ANTHROPIC_API_KEY", value: set("ANTHROPIC_API_KEY") });
    lines.push({ label: "AI_ONLINE_MODEL", value: clean(env.AI_ONLINE_MODEL) || `Not set (${DEFAULT_ONLINE_MODEL})` });
  }
  lines.push({ label: "AI_TIMEOUT_MS", value: `${timeoutFrom(env.AI_TIMEOUT_MS) / 1000} seconds` });
  return lines;
}

/** The variables the assistants read, from process.env (server code passes this to aiConfigFrom). */
export function aiEnvOf(source: Record<string, string | undefined>): AiEnv {
  const out: AiEnv = {};
  for (const n of AI_ENV_NAMES) out[n] = source[n];
  return out;
}
