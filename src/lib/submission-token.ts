/**
 * One-time submission tokens (GAP-057): the rules a form and its action share.
 * Pure (no database, no server-only import), so the server, the component that
 * renders the field and a pure spec all read the same rules. The claim itself
 * is in @/lib/submission.
 *
 * Every covered form carries a fresh random token, drawn on the server each
 * time the form is rendered (<SubmissionToken />). Its action claims the token
 * in the transaction that writes the record; the same rendered form sent a
 * second time (back to back or at the same moment) finds it claimed, writes
 * nothing and says ALREADY_SENT. A post with no token (a page opened before
 * tokens existed) is handled as it was before.
 */

/** The hidden field every covered form posts its token in. */
export const SUBMISSION_FIELD = "submissionToken";

/** What a second submission of the same form is told. Shown as an info toast. */
export const ALREADY_SENT = "Already recorded: this form was sent once already.";

/** base64url, 16 to 64 characters: what newSubmissionToken draws and form_submission's CHECK accepts. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,64}$/;

/** Random bytes per token: 18 bytes, 144 bits, 24 base64url characters. */
const TOKEN_BYTES = 18;

/** Is this a token as the forms send it? */
export function isSubmissionToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_SHAPE.test(value);
}

/**
 * The token a form posted, or null when it sent none. A value that is not a
 * token (blank, too long, other characters) counts as none, so it is handled
 * like a page from before tokens; it is never written to the table.
 */
export function readSubmissionToken(fd: Pick<FormData, "get">): string | null {
  const raw = fd.get(SUBMISSION_FIELD);
  return isSubmissionToken(raw) ? raw : null;
}

/** A fresh token: 144 random bits, base64url. Drawn per render, never reused. */
export function newSubmissionToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Claimed tokens older than this are purged: a form left open that long is sent as new. */
export const SUBMISSION_TTL_DAYS = 30;

/** At most this many expired tokens are purged by one claim, so a claim stays cheap. */
export const SUBMISSION_PURGE_BATCH = 50;
