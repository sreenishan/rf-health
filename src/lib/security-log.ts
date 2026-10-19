import { cache } from "react";
import { headers } from "next/headers";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, securityEvent } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/constants";
import {
  REFUSAL_REPEAT_MS,
  accessRefusedEvent,
  clientAddress,
  clientAgent,
  type AccessRefusal,
  type Change,
  type SecurityAction,
} from "@/lib/security-events";

/**
 * Writes security and administrative events (HMIS-019). Pass the transaction
 * that makes the change, so the event and the change commit or roll back
 * together; with no change to make (a sign-in), pass `db`. Rows are only ever
 * inserted, and never hold a password or a hash.
 */

type Writer = Pick<typeof db, "insert">;

/** Where a request came from, as the platform reported it. */
export type RequestSource = { ip: string | null; userAgent: string | null };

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

export type SecurityEventInput = {
  action: SecurityAction;
  /** Who did it; null when nobody was signed in. */
  actorId: number | null;
  /** The login it is about, when there is one. */
  targetUserId?: number | null;
  /** For masters: which master and which row. */
  entity?: string | null;
  entityId?: number | null;
  summary: string;
  changes?: Change[];
  source: RequestSource;
};

export async function recordSecurityEvent(writer: Writer, event: SecurityEventInput): Promise<void> {
  await writer.insert(securityEvent).values({
    at: new Date(),
    action: event.action,
    actorId: event.actorId,
    targetUserId: event.targetUserId ?? null,
    entity: event.entity ?? null,
    entityId: event.entityId ?? null,
    summary: event.summary,
    changes: event.changes ?? [],
    ip: event.source.ip,
    userAgent: event.source.userAgent,
  });
}

/* ── Refused screens and actions (GAP-090) ──────────────────────────────── */

type RefusedLogin = { id: number; name: string; role: string };

/**
 * Record that a signed-in login was refused a screen or an action, once per
 * login, kind and target per REFUSAL_REPEAT_MS: under a transaction-scoped
 * advisory lock on the three, a refusal already recorded in that time is not
 * written again, so a reload loop (or the shell and the page refusing the same
 * request) writes one row. The lock is only tried, never waited for: a
 * refusal of the same three being recorded at this moment (a burst of
 * parallel requests) is the one row, so this one returns at once without a
 * read or a write, and no request queues behind another's logging. Never
 * throws: a refusal stands whether or not it could be recorded. Callers pass
 * only signed-in logins; signed-out requests are not recorded (nothing to
 * attribute them to).
 */
export async function recordAccessRefused(user: RefusedLogin, refusal: AccessRefusal): Promise<void> {
  try {
    const source = await requestSource();
    const draft = accessRefusedEvent(user, refusal, (r) => ROLE_LABEL[r] ?? r);
    const now = new Date();
    await db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtext('access_refused'), hashtext(${`${user.id}|${draft.action}|${draft.entity}`})) as locked`
      );
      // Being recorded by another request right now: that row is this one.
      if (!rows[0]?.locked) return;
      const recent = await tx
        .select({ id: securityEvent.id })
        .from(securityEvent)
        .where(
          and(
            eq(securityEvent.action, draft.action),
            gt(securityEvent.at, new Date(now.getTime() - REFUSAL_REPEAT_MS)),
            eq(securityEvent.actorId, user.id),
            eq(securityEvent.entity, draft.entity)
          )
        )
        .limit(1);
      if (recent.length > 0) return;
      await recordSecurityEvent(tx, {
        action: draft.action,
        actorId: user.id,
        entity: draft.entity,
        summary: draft.summary,
        changes: draft.changes,
        source,
      });
    });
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
 * A server action refused by authorize(). The action is named when the request
 * identifies it: a form sent by the page's script carries the action's id in a
 * Next-Action header, looked up in Next's own action manifest (best effort: not
 * a public interface, so an unknown id is kept as the id). A form sent without
 * script carries the id in its body, out of reach here: the address it was sent
 * to and the roles the action accepts are recorded instead.
 */
export async function recordActionRefused(user: RefusedLogin, allowedRoles: readonly string[]): Promise<void> {
  let actionId: string | null = null;
  let path: string | null = null;
  try {
    const h = await headers();
    actionId = h.get("next-action");
    path = h.get("x-pathname");
  } catch {}
  await recordAccessRefused(user, { kind: "action", action: actionName(actionId), actionId, path, allowedRoles });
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
