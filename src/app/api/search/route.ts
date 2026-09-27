import { NextResponse, type NextRequest } from "next/server";
import { desc, ilike, or } from "drizzle-orm";
import { db, patient } from "@/lib/db";
import { canAccess, getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Patient lookup for the command palette (Ctrl+K). Signed-in staff only, and
 * only roles that may open a patient record. Matches name, UHID or phone.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const q = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 60);
  if (q.length < 2 || !canAccess(user.role, "/patients/0")) return NextResponse.json({ patients: [] });

  const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const patients = await db
    .select({ id: patient.id, name: patient.name, uhid: patient.uhid, age: patient.age, sex: patient.sex, phone: patient.phone })
    .from(patient)
    .where(or(ilike(patient.name, like), ilike(patient.uhid, like), ilike(patient.phone, like)))
    .orderBy(desc(patient.id))
    .limit(8);

  return NextResponse.json({ patients }, { headers: { "Cache-Control": "no-store" } });
}
