import { cache } from "react";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/role-labels";
import { accessRefusedEvent, clientAddress, clientAgent, type AccessRefusal } from "@/lib/security-events";
import { recordRefusalOnce, type RequestSource } from "@/lib/security-record";

/**
 * Writes security and administrative events (HMIS-019). Pass the transaction
 * that makes the change, so the event and the change commit or roll back
 * together; with no change to make (a sign-in), pass `db`. Rows are only ever
 * inserted, and never hold a password or a hash. The writes themselves are in
 * @/lib/security-record (no server-only imports, so they are unit tested);
 * this module adds the request and the connection.
 */
export { recordSecurityEvent, type RequestSource, type SecurityEventInput } from "@/lib/security-record";

/** Read before a transaction opens (headers are request state, not database state). */
export async function requestSource(): Promise<RequestSource> {
  try {
    const h = await headers();
    return { ip: clientAddress(h.get("x-forwarded-for"), h.get("x-real-ip")), userAgent: clientAgent(h.get("user-agent")) };
  } catch {
    // Outside a request (a script): nothing to record.
    return { ip: null, userAgent: null };
  }
}

/* ── Refused screens and actions (GAP-090) ──────────────────────────────── */

type RefusedLogin = { id: number; name: string; role: string };

/**
 * Record that a signed-in login was refused a screen or an action, once per
 * login, kind and target per REFUSAL_REPEAT_MS (recordRefusalOnce): a refusal
 * already recorded in that time is not written again, so a reload loop (or the
 * shell and the page refusing the same request) writes one row. Its advisory
 * lock is only tried, never waited for: a refusal of the same three being
 * recorded at this moment (a burst of parallel requests) is the one row, so
 * this one returns at once without a read or a write, and no request queues
 * behind another's logging. Never throws: a refusal stands whether or not it
 * could be recorded. Callers pass only signed-in logins; signed-out requests
 * are not recorded (nothing to attribute them to).
 */
export async function recordAccessRefused(user: RefusedLogin, refusal: AccessRefusal): Promise<void> {
  try {
    const source = await requestSource();
    const draft = accessRefusedEvent(user, refusal, (r) => ROLE_LABEL[r] ?? r);
    await recordRefusalOnce(db, { actorId: user.id, ...draft, source }, new Date());
  } catch {
    // Recording is best effort here: the refusal itself never depends on it.
  }
}

/**
 * A screen refused to a signed-in login (requirePageAccess, or the app shell
 * showing No access). Once per request: the shell and the page both refuse a
 * page they render together, and React's per-request cache folds the two into
 * one write. A router prefetch is not recorded: nobody asked for that screen,
 * and it is refused all the same when they do.
 */
export const recordPageRefused = cache(async (userId: number, name: string, role: string, path: string | null) => {
  try {
    const h = await headers();
    if (h.get("next-router-prefetch") || h.get("next-router-segment-prefetch")) return;
  } catch {}
  await recordAccessRefused({ id: userId, name, role }, { kind: "page", path });
});

/**
 * A server action refused by authorize(). The action is named when the action
 * named itself to authorize() (`known`: every action in ADMIN_REFUSED does), or
 * when the request identifies it: a form sent by the page's script carries the
 * action's id in a Next-Action header, looked up in Next's own action manifest
 * (best effort: not a public interface, so an unknown id is kept as the id). A
 * form sent without script carries the id in its body, out of reach here: for
 * an action that did not name itself, the address it was sent to and the roles
 * the action accepts are recorded instead.
 */
export async function recordActionRefused(user: RefusedLogin, allowedRoles: readonly string[], known: string | null = null): Promise<void> {
  let actionId: string | null = null;
  let path: string | null = null;
  try {
    const h = await headers();
    actionId = h.get("next-action");
    path = h.get("x-pathname");
  } catch {}
  await recordAccessRefused(user, { kind: "action", action: known ?? actionName(actionId), actionId, path, allowedRoles });
}

/** The exported name of the server action with this id, from Next's runtime manifest; null when unknown. */
function actionName(id: string | null): string | null {
  if (!id) return null;
  try {
    const manifests = (globalThis as Record<symbol, unknown>)[Symbol.for("next.server.manifests")] as
      | { serverActionsManifest?: { node?: Record<string, { exportedName?: unknown } | undefined> } }
      | undefined;
    const name = manifests?.serverActionsManifest?.node?.[id]?.exportedName;
    return typeof name === "string" ? name : null;
  } catch {
    return null;
  }
}
