/** The AI Assist demo's tabs: a plain module, so the server page and the client demo share the real array. */
export const AI_TABS = ["copilot", "summary", "voice", "investigations", "prescription"] as const;
export type AiTab = (typeof AI_TABS)[number];
