import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { appointment, consultant, db, encounter, first, patient } from "@/lib/db";
import { canAccess, getCurrentUser } from "@/lib/auth";
import { canSeeClinicalFlags } from "@/lib/access";
import { currentLocation } from "@/components/patient-header";
import { parseId } from "@/lib/ids";
import { allergySummaryOf } from "@/lib/patient-allergies";
import { maskedAadhaarOf } from "@/lib/patient-identity";

export const dynamic = "force-dynamic";

/**
 * The patient quick-view drawer's data: identity, clinical flags, where the
 * patient is now, the last few visits and the latest appointments on record
 * (read only: patient appointments were retired on 17 Nov 2026; the rows
 * already on file stay readable here and on the record). Signed-in
 * staff whose role may open a patient record only; nothing is cached. The
 * clinical flags (allergies, blood group) are left out for the billing desk.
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
    .orderBy(desc(encounter.startedAt), desc(encounter.id))
    .limit(4);

  const appointments = await db
    .select({
      id: appointment.id,
      slotAt: appointment.slotAt,
      status: appointment.status,
      department: appointment.department,
      consultant: consultant.name,
    })
    .from(appointment)
    .innerJoin(consultant, eq(consultant.id, appointment.consultantId))
    .where(eq(appointment.patientId, id))
    .orderBy(desc(appointment.slotAt), desc(appointment.id))
    .limit(3);

  // Allergies and blood group to every role but the billing desk (owner, 13 Nov 2026; CLINICAL_FLAG_ROLES):
  // for billing they are neither read nor sent, and `clinicalFlags: false` says so.
  const flags = canSeeClinicalFlags(user.role);
  return NextResponse.json(
    {
      patient: {
        id: p.id,
        name: p.name,
        uhid: p.uhid,
        age: p.age,
        sex: p.sex,
        phone: p.phone,
        // Masked only (XXXX XXXX 1234), or null for none on record; never the number.
        aadhaar: await maskedAadhaarOf(p.id),
        ...(flags ? { bloodGroup: p.bloodGroup, allergies: p.allergies } : {}),
        createdAt: p.createdAt,
      },
      clinicalFlags: flags,
      // Additive (consents plan B6): the allergy list merged with the registration text; `allergies` is kept as it was.
      ...(flags ? { allergyList: await allergySummaryOf(p) } : {}),
      location: await currentLocation(id),
      visits,
      appointments,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
