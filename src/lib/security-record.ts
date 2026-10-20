import { and, eq, gt, sql } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { securityEvent } from "@/lib/db/schema";
import { REFUSAL_REPEAT_MS, type Change, type SecurityAction } from "@/lib/security-events";

/**
 * The security_event writes behind @/lib/security-log, given the database or
 * transaction to write with. No server-only imports (no connection, no request
 * headers), so they are tested against a stand-in client
 * (tests/access-security-rules.spec.ts). Server code imports them through
 * @/lib/security-log.
 */

type Writer = Pick<Db, "insert">;

/** Where a request came from, as the platform reported it. */
export type RequestSource = { ip: string | null; userAgent: string | null };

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

/** A refusal to record: who was refused (actorId), the kind, the target (entity), and what to say. */
export type RefusalRecord = {
  actorId: number;
  action: SecurityAction;
  entity: string;
  summary: string;
  changes: Change[];
  source: RequestSource;
};

/**
 * What became of a refusal: written now; already written within
 * REFUSAL_REPEAT_MS; or being written by another request at this moment.
 */
export type RefusalOutcome = "recorded" | "already-recorded" | "being-recorded";

/**
 * Records a refusal once per login, kind and target per REFUSAL_REPEAT_MS
 * (GAP-090), in one transaction on `database`, under a transaction-scoped
 * advisory lock on the three.
 *
 * The lock is only TRIED (pg_try_advisory_xact_lock), never waited for (F2):
 * when another request holds it, that request is writing this very row, so
 * this one returns at once, with no read and no write, and no request queues
 * behind another's logging (a burst of parallel refusals from one login once
 * did, holding connections). With the lock, a refusal already recorded in the
 * last REFUSAL_REPEAT_MS is not written again; otherwise one row is inserted.
 */
export async function recordRefusalOnce(database: Pick<Db, "transaction">, refusal: RefusalRecord, now: Date): Promise<RefusalOutcome> {
  return database.transaction(async (tx) => {
    const { rows } = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtext('access_refused'), hashtext(${`${refusal.actorId}|${refusal.action}|${refusal.entity}`})) as locked`
    );
    // Being recorded by another request right now: that row is this one.
    if (!rows[0]?.locked) return "being-recorded";
    const recent = await tx
      .select({ id: securityEvent.id })
      .from(securityEvent)
      .where(
        and(
          eq(securityEvent.action, refusal.action),
          gt(securityEvent.at, new Date(now.getTime() - REFUSAL_REPEAT_MS)),
          eq(securityEvent.actorId, refusal.actorId),
          eq(securityEvent.entity, refusal.entity)
        )
      )
      .limit(1);
    if (recent.length > 0) return "already-recorded";
    await recordSecurityEvent(tx, {
      action: refusal.action,
      actorId: refusal.actorId,
      entity: refusal.entity,
      summary: refusal.summary,
      changes: refusal.changes,
      source: refusal.source,
    });
    return "recorded";
  });
}
