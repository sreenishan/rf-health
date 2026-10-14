import { headers } from "next/headers";
import { db, securityEvent } from "@/lib/db";
import { clientAddress, clientAgent, type Change, type SecurityAction } from "@/lib/security-events";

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
