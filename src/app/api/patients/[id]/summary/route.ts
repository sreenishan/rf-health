import { NextResponse } from "next/server";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { appointment, consultant, db, encounter, first, patient } from "@/lib/db";
import { canAccess, getCurrentUser } from "@/lib/auth";
import { currentLocation } from "@/components/patient-header";
import { parseId } from "@/lib/ids";
import { allergySummaryOf } from "@/lib/patient-allergies";

export const dynamic = "force-dynamic";

/**
 * The patient quick-view drawer's data: identity, clinical flags, where the
 * patient is now, the last few visits and the next appointments. Signed-in
 * staff whose role may open a patient record only; nothing is cached.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isInteger(id) || !canAccess(user.role, `/patients/${id}`)) {
    return NextResponse.json({ error: "Not available" }, { status: 403 });
  }
  // Beyond the range of patient.id (int4) no patient has that id: not found, never a database error (GAP-154).
  if (parseId(raw) === null) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const p = await db.select().from(patient).where(eq(patient.id, id)).then(first);
  if (!p) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const visits = await db
    .select({
      id: encounter.id,
      type: encounter.type,
      department: encounter.department,
      status: encounter.status,
      startedAt: encounter.startedAt,
      consultant: consultant.name,
    })
    .from(encounter)
    .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
    .where(eq(encounter.patientId, id))
    .orderBy(desc(encounter.startedAt))
    .limit(4);

  const upcoming = await db
    .select({
      id: appointment.id,
      slotAt: appointment.slotAt,
      status: appointment.status,
      department: appointment.department,
      consultant: consultant.name,
    })
    .from(appointment)
    .innerJoin(consultant, eq(consultant.id, appointment.consultantId))
    .where(
      and(
        eq(appointment.patientId, id),
        inArray(appointment.status, ["booked", "confirmed"]),
        gte(appointment.slotAt, new Date())
      )
    )
    .orderBy(asc(appointment.slotAt))
    .limit(3);

  return NextResponse.json(
    {
      patient: {
        id: p.id,
        name: p.name,
        uhid: p.uhid,
        age: p.age,
        sex: p.sex,
        phone: p.phone,
        bloodGroup: p.bloodGroup,
        allergies: p.allergies,
        createdAt: p.createdAt,
      },
      // Additive (consents plan B6): the allergy list merged with the registration text; `allergies` is kept as it was.
      allergyList: await allergySummaryOf(p),
      location: await currentLocation(id),
      visits,
      upcoming,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
