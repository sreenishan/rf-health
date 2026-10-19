import Link from "next/link";
import { AlertTriangle, BedDouble, CalendarDays, MapPin, Phone, Stethoscope } from "lucide-react";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { admission, bed, bedOccupancy, db, encounter, first, ward, type Patient } from "@/lib/db";
import { canAccess, getCurrentUser } from "@/lib/auth";
import { AllergyChip, BloodGroupChip, allergyState } from "@/components/allergy-status";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import { dayOfStay } from "@/lib/money";
import { ageSex, cn, fmtDate } from "@/lib/utils";

export type Location =
  | { kind: "ipd"; ward: string; bed: string; day: number }
  | { kind: "opd"; department: string; status: string }
  | null;

/** Where the patient is right now: an open admission's bed, else an open OPD visit. */
export async function currentLocation(patientId: number): Promise<Location> {
  const stay = await db
    .select({ ward: ward.name, bed: bed.bedNumber, admittedAt: admission.admittedAt })
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(bedOccupancy, and(eq(bedOccupancy.admissionId, admission.id), isNull(bedOccupancy.toTs)))
    .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
    .innerJoin(ward, eq(ward.id, bed.wardId))
    .where(and(eq(encounter.patientId, patientId), isNull(admission.dischargedAt)))
    .orderBy(desc(admission.admittedAt))
    .limit(1)
    .then(first);
  if (stay) {
    return { kind: "ipd", ward: stay.ward, bed: stay.bed, day: dayOfStay(stay.admittedAt) };
  }
  const visit = await db
    .select({ department: encounter.department, status: encounter.status })
    .from(encounter)
    .where(
      and(
        eq(encounter.patientId, patientId),
        eq(encounter.type, "opd"),
        isNull(encounter.endedAt),
        inArray(encounter.status, ["waiting", "vitals_done", "in_consultation", "consulted", "admission_advised"])
      )
    )
    .orderBy(desc(encounter.startedAt))
    .limit(1)
    .then(first);
  if (visit) return { kind: "opd", department: visit.department, status: ENCOUNTER_STATUS[visit.status as EncounterStatus] ?? visit.status };
  return null;
}

/**
 * The identity banner at the top of every patient-context screen: profile,
 * consultation, ward view, billing. Shared so the same patient reads
 * identically wherever staff encounter them, like the header of an EMR.
 *
 * Allergies are rendered in the critical tone: it is the one clinical fact on
 * this bar that changes what a doctor is allowed to do. The allergy status is
 * always shown (UI-01): the red strip when one is recorded, "Allergies: Nil
 * known" when someone checked and found none, and an amber "Allergies not
 * recorded" when the field is blank, with an Update link for a role that may
 * edit the patient. The blood group is a neutral chip, so red means allergy.
 *
 * On desktop the banner stays pinned under the app header while the page
 * scrolls, with the patient's current location (bed, or OPD desk) beside the
 * name, so nobody charts against the wrong patient.
 */
export async function PatientHeader({
  patient,
  right,
  linkToProfile = true,
}: {
  patient: Patient;
  right?: React.ReactNode;
  linkToProfile?: boolean;
}) {
  const name = linkToProfile ? (
    <Link href={`/patients/${patient.id}`} className="hover:text-accent">
      {patient.name}
    </Link>
  ) : (
    patient.name
  );

  const location = await currentLocation(patient.id);
  const allergies = patient.allergies?.trim();
  const allergy = allergyState(allergies);
  const hasAllergy = allergy === "recorded";
  // "Update" on a blank allergy field, only for a role that may edit the patient.
  const me = allergy === "not-recorded" ? await getCurrentUser() : null;
  const editHref = `/patients/${patient.id}/edit`;
  const updateHref = me && canAccess(me.role, editHref) ? editHref : undefined;
  const initials = patient.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  return (
    <div
      data-patient-banner
      className="mb-[20px] overflow-hidden rounded-[12px] border border-line bg-white/95 shadow-[0_1px_2px_rgb(15_29_43/0.04),0_8px_24px_-12px_rgb(15_29_43/0.12)] backdrop-blur-[6px] lg:sticky lg:top-[64px] lg:z-10"
    >
      <div className="flex flex-col gap-[16px] px-[20px] py-[16px] md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-[14px]">
          <span
            aria-hidden
            className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-full bg-rail text-[15px] font-semibold tracking-[0.02em] text-white"
          >
            {initials}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-[10px] gap-y-[6px]">
              <h2 className="text-[19px] font-semibold leading-[24px] tracking-[-0.02em] text-ink">
                {name}
              </h2>
              <span className="rounded-[6px] border border-line bg-surface-3 px-[7px] py-[2px] font-mono text-[12px] text-ink-2 tnum">
                {patient.uhid}
              </span>
              {location && (
                <span
                  className={cn(
                    "inline-flex items-center gap-[5px] rounded-full border px-[9px] py-[2px] text-[12px] font-medium",
                    location.kind === "ipd"
                      ? "border-info-border bg-info-soft text-info"
                      : "border-warn-border bg-warn-soft text-warn"
                  )}
                >
                  {location.kind === "ipd" ? (
                    <>
                      <BedDouble size={13} strokeWidth={2} aria-hidden />
                      {location.ward} · {location.bed} · Day {location.day}
                    </>
                  ) : (
                    <>
                      <Stethoscope size={13} strokeWidth={2} aria-hidden />
                      OPD · {location.department} · {location.status}
                    </>
                  )}
                </span>
              )}
            </div>
            <dl className="mt-[6px] flex flex-wrap items-center gap-x-[16px] gap-y-[4px] text-[12.5px] text-ink-3">
              <div className="flex items-center gap-[6px]">
                <dt className="sr-only">Age and sex</dt>
                <dd className="font-medium text-ink-2 tnum">{ageSex(patient.age, patient.sex)}</dd>
              </div>
              {allergy === "none-known" && (
                <div className="flex items-center gap-[6px]">
                  <dt>Allergies</dt>
                  <dd>
                    <AllergyChip allergies={allergies} />
                  </dd>
                </div>
              )}
              {allergy === "not-recorded" && (
                <div className="flex items-center gap-[6px]">
                  <dt className="sr-only">Allergies</dt>
                  <dd>
                    <AllergyChip allergies={allergies} updateHref={updateHref} />
                  </dd>
                </div>
              )}
              {patient.bloodGroup && (
                <div className="flex items-center gap-[6px]">
                  <dt>Blood</dt>
                  <dd>
                    <BloodGroupChip group={patient.bloodGroup} />
                  </dd>
                </div>
              )}
              <div className="flex items-center gap-[6px]">
                <dt>
                  <Phone size={13} strokeWidth={1.75} aria-label="Phone" />
                </dt>
                <dd className="tnum">{patient.phone}</dd>
              </div>
              <div className="flex min-w-0 items-center gap-[6px]">
                <dt>
                  <MapPin size={13} strokeWidth={1.75} aria-label="Address" />
                </dt>
                <dd className="max-w-[46ch] truncate" title={patient.address}>
                  {patient.address}
                </dd>
              </div>
              <div className="flex items-center gap-[6px]">
                <dt>
                  <CalendarDays size={13} strokeWidth={1.75} aria-label="Registered" />
                </dt>
                <dd>Registered {fmtDate(patient.createdAt)}</dd>
              </div>
            </dl>
          </div>
        </div>
        {right && <div className="flex shrink-0 flex-wrap items-center gap-[8px]">{right}</div>}
      </div>

      {hasAllergy && (
        <p
          role="note"
          data-allergy-banner
          className="flex items-center gap-[8px] border-t border-critical-border bg-critical-soft px-[20px] py-[8px] text-[12.5px] font-medium text-critical"
        >
          <AlertTriangle size={14} strokeWidth={2.25} className="shrink-0" />
          <span className="font-semibold uppercase tracking-[0.05em]">Allergies</span>
          {allergies}
        </p>
      )}
    </div>
  );
}
