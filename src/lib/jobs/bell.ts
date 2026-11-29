import "server-only";
import { and, desc, eq, gt, inArray, or } from "drizzle-orm";
import { db, jobAlert } from "@/lib/db";
import { isUndefinedTable } from "@/lib/db/errors";
import { canAccess, landingFor } from "@/lib/access";
import { modulesOf } from "@/lib/modules";

/** How many background-job alerts the bell shows at most, newest first. */
const BELL_JOB_ALERTS = 20;

export type BellNote = { key: string; severity: "critical" | "warn"; text: string; href: string; at: string | null };

/**
 * The background jobs' alerts for the header bell: those still showing
 * (expires_at ahead), for the login's role or the login itself, warn and
 * critical only (an info alert, such as the day-end collections report, is
 * read on the Background Jobs page). A link the login may not open is
 * replaced by its landing screen. An empty list while the job tables are not
 * in the database yet (0034).
 */
export async function jobBellNotes(user: { id: number; role: string; active?: boolean | null }, now: Date): Promise<BellNote[]> {
  let rows: { id: number; severity: string; text: string; href: string | null; updatedAt: Date }[];
  try {
    rows = await db
      .select({ id: jobAlert.id, severity: jobAlert.severity, text: jobAlert.text, href: jobAlert.href, updatedAt: jobAlert.updatedAt })
      .from(jobAlert)
      .where(
        and(
          gt(jobAlert.expiresAt, now),
          inArray(jobAlert.severity, ["warn", "critical"]),
          or(eq(jobAlert.audienceRole, user.role), eq(jobAlert.audienceUserId, user.id)),
        ),
      )
      .orderBy(desc(jobAlert.updatedAt), desc(jobAlert.id))
      .limit(BELL_JOB_ALERTS);
  } catch (e) {
    if (isUndefinedTable(e)) return [];
    throw e;
  }
  if (rows.length === 0) return [];
  const modules = await modulesOf(user);
  return rows.map((r) => {
    const path = (r.href ?? "").split("?")[0];
    return {
      key: `job-${r.id}`,
      severity: r.severity === "critical" ? "critical" : "warn",
      text: r.text,
      href: r.href && canAccess(user.role, path, modules) ? r.href : landingFor(user.role),
      at: r.updatedAt.toISOString(),
    };
  });
}
