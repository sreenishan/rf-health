import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { alertHrefFor, getAlerts, type Alert } from "@/app/(app)/dashboard/_lib/insights";
import { getCensus } from "@/app/(app)/reports/_lib/report-data";
import { dayKey, resolveRange } from "@/app/(app)/reports/_lib/range";
import { jobBellNotes, type BellNote } from "@/lib/jobs/bell";

export const dynamic = "force-dynamic";

/** Which live alerts each role acts on. Roles not listed get only the background jobs' alerts (@/lib/jobs/bell). */
const AUDIENCE: Record<string, Alert["audience"][]> = {
  admin: ["lab", "ward", "beds", "casualty", "results"],
  // A red casualty case still waiting reaches the doctor and the nurse (HMIS-004).
  // An amended lab result or an imaging addendum reaches the ordering doctor (GAP-008).
  doctor: ["lab", "ward", "casualty", "results"],
  nurse: ["ward", "beds", "casualty"],
  lab: ["lab"],
  front_desk: ["beds"],
};

/**
 * Header notifications. Signed-in staff only (anyone else gets an empty list), filtered to the role, and
 * reduced to the privacy-safe `brief` (UHIDs and bed numbers, never names).
 */
export async function GET() {
  const user = await getCurrentUser();
  // Signed out (or signed out mid-poll): nothing to show, and nothing leaks.
  if (!user) return NextResponse.json({ alerts: [] });
  const wants = AUDIENCE[user.role] ?? [];
  const now = new Date();
  // The background jobs' alerts (overdue doses, stock, stuck requests...) for
  // this role or this login, after the live ones; none until 0034 is applied.
  const jobs = await jobNotesOrNone(user, now);
  if (wants.length === 0) return NextResponse.json({ alerts: jobs }, { headers: { "Cache-Control": "no-store" } });

  const census = await getCensus(resolveRange({ from: dayKey(now), to: dayKey(now) }));
  // A doctor linked to a consultant hears of corrections to that consultant's
  // orders only; the administrator, and a doctor login with no link, of all.
  const results = wants.includes("results")
    ? { consultantId: user.role === "doctor" ? (user.consultantId ?? null) : null }
    : null;
  const alerts = (await getAlerts(now, census.wards, user.role, { casualty: wants.includes("casualty"), results }))
    .filter((a) => wants.includes(a.audience))
    .map((a) => ({ key: a.key, severity: a.severity, text: a.brief, href: alertHrefFor(a, user.role), at: a.at?.toISOString() ?? null }));

  return NextResponse.json({ alerts: [...alerts, ...jobs] }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * The job alerts, or none when reading them fails: the bell polls this route
 * from every page, and a fault in the job tables must not turn the live
 * alerts into a 500. Logs the database's error code only (no query, no
 * parameters, nothing about a patient).
 */
async function jobNotesOrNone(user: Parameters<typeof jobBellNotes>[0], now: Date): Promise<BellNote[]> {
  try {
    return await jobBellNotes(user, now);
  } catch (e) {
    const err = e as { code?: unknown; cause?: { code?: unknown } } | null;
    const code = typeof err?.code === "string" ? err.code : typeof err?.cause?.code === "string" ? err.cause.code : "unknown";
    console.error(`[alerts] background-job alerts left out of the bell: read failed (code ${code})`);
    return [];
  }
}
