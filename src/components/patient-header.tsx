import Link from "next/link";
import { AlertTriangle, BedDouble, CalendarDays, MapPin, Phone, Stethoscope } from "lucide-react";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { admission, bed, bedOccupancy, db, encounter, first, ward, type Patient } from "@/lib/db";
import { canAccess, getCurrentUser } from "@/lib/auth";
import { canSeeClinicalFlags } from "@/lib/access";
import { AllergyChip, AllergyItems, BloodGroupChip } from "@/components/allergy-status";
import { allergySummaryOf } from "@/lib/patient-allergies";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import { dayOfStay } from "@/lib/money";
import { ageSex, fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { PinnedBannerClearance } from "@/components/pinned-banner-clearance";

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
 * Since the structured allergy list (consents plan, Phase 5, B6) the strip
 * lists each allergy on it with "Verified by Dr X" or "Patient-reported – not
 * verified", and the registration text labelled "Recorded at registration –
 * not verified"; refuted and entered-in-error allergies are never on it.
 * The billing desk is shown neither the allergies nor the blood group (owner
 * decision, 13 Nov 2026; CLINICAL_FLAG_ROLES in @/lib/access): for billing they
 * are not read at all.
 *
 * On desktop the banner stays pinned under the app header while the page
 * scrolls, with the patient's current location (bed, or OPD desk) beside the
 * name, so nobody charts against the wrong patient.
 *
 * UI-35: the banner is a solid white card (no blur over data, CONVENTIONS),
 * pinned at one offset: flush under the app header's 61px (its 60px row and
 * hairline), on an opaque collar of the page ground. The collar keeps the
 * banner's resting place (3px under the header) and hides whatever scrolls
 * beneath it, at the gap and behind the rounded corners alike. While it is
 * pinned, the page's scroll padding clears it (PinnedBannerClearance), so an
 * anchor or a focused field never lands beneath it, and a consultation's
 * sticky note bands stick under it (NoteBandOffset reads the collar).
 *
 * `nameAs`: the name's heading level. "h1" where the banner is the page's own
 * title (the patient record, UI-25); "h2" (the default) on every other screen,
 * which has its own h1. Only the element changes, never the look.
 */
export async function PatientHeader({
  patient,
  right,
  linkToProfile = true,
  nameAs: Name = "h2",
}: {
  patient: Patient;
  right?: React.ReactNode;
  linkToProfile?: boolean;
  nameAs?: "h1" | "h2";
}) {
  const name = linkToProfile ? (
    <Link href={`/patients/${patient.id}`} className="hover:text-accent">
      {patient.name}
    </Link>
  ) : (
    patient.name
  );

  const location = await currentLocation(patient.id);
  const me = await getCurrentUser();
  // Allergies and blood group to every role but the billing desk (owner, 13 Nov 2026; CLINICAL_FLAG_ROLES):
  // for billing neither is read nor rendered.
  const flags = canSeeClinicalFlags(me?.role);
  const allergies = flags ? patient.allergies?.trim() : undefined;
  // The structured list merged with the registration text (consents plan B6): red when any allergy is on it.
  const summary = flags ? await allergySummaryOf(patient) : null;
  const allergy = summary?.state ?? null;
  const hasAllergy = allergy === "recorded";
  // "Update" on a blank allergy field, only for a role that may edit the patient.
  const editHref = `/patients/${patient.id}/edit`;
  const updateHref = allergy === "not-recorded" && me && canAccess(me.role, editHref) ? editHref : undefined;
  const bloodGroup = flags ? patient.bloodGroup : null;
  const initials = patient.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  return (
    // The collar: pinned at the header's height (lg), the page ground above and
    // behind the card. The negative margin cancels its 3px at rest.
    <div className="mb-[20px] lg:sticky lg:top-[61px] lg:z-10 lg:-mt-[3px] lg:bg-canvas lg:pt-[3px]">
      <PinnedBannerClearance />
      <div data-patient-banner className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div className="flex flex-col gap-[16px] px-gutter-sm py-[16px] sm:px-gutter md:flex-row md:items-center md:justify-between">
          <div className="flex min-w-0 items-center gap-[14px]">
            <span
              aria-hidden
              className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-full bg-rail text-[15px] font-semibold tracking-[0.02em] text-white"
            >
              {initials}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-[10px] gap-y-[6px]">
                <Name className="min-w-0 break-words text-[20px] font-semibold leading-[26px] tracking-[-0.02em] text-ink">
                  {name}
                </Name>
                <span className="rounded-chip border border-line bg-surface-3 px-[7px] py-[2px] font-mono text-caption text-ink-2 tnum">
                  {patient.uhid}
                </span>
                {location && (
                  // Where the patient is now: words and an icon on the tone's soft ground. It may
                  // wrap on a phone rather than run past the card.
                  <Badge
                    tone={location.kind === "ipd" ? "info" : "warn"}
                    icon={
                      location.kind === "ipd" ? (
                        <BedDouble strokeWidth={2.25} />
                      ) : (
                        <Stethoscope strokeWidth={2.25} />
                      )
                    }
                    className="whitespace-normal px-[8px] text-caption leading-[18px] font-medium"
                  >
                    {location.kind === "ipd" ? (
                      <span>
                        {location.ward} · {location.bed} · Day {location.day}
                      </span>
                    ) : (
                      <span>
                        OPD · {location.department} · {location.status}
                      </span>
                    )}
                  </Badge>
                )}
              </div>
              <dl className="mt-[6px] flex flex-wrap items-center gap-x-[16px] gap-y-[4px] text-label text-ink-3">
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
                {bloodGroup && (
                  <div className="flex items-center gap-[6px]">
                    <dt>Blood</dt>
                    <dd>
                      <BloodGroupChip group={bloodGroup} />
                    </dd>
                  </div>
                )}
                <div className="flex items-center gap-[6px]">
                  <dt className="flex">
                    <Phone size={13} strokeWidth={1.75} aria-label="Phone" />
                  </dt>
                  <dd className="tnum">{patient.phone}</dd>
                </div>
                <div className="flex min-w-0 items-center gap-[6px]">
                  <dt className="flex">
                    <MapPin size={13} strokeWidth={1.75} aria-label="Address" />
                  </dt>
                  <dd className="max-w-[46ch] truncate" title={patient.address}>
                    {patient.address}
                  </dd>
                </div>
                <div className="flex items-center gap-[6px]">
                  <dt className="flex">
                    <CalendarDays size={13} strokeWidth={1.75} aria-label="Registered" />
                  </dt>
                  <dd className="tnum">Registered {fmtDate(patient.createdAt)}</dd>
                </div>
              </dl>
            </div>
          </div>
          {right && <div className="flex shrink-0 flex-wrap items-center gap-[8px]">{right}</div>}
        </div>

        {hasAllergy && summary && (
          <p
            role="note"
            data-allergy-banner
            className="flex items-start gap-[8px] border-t border-critical-border bg-critical-soft px-gutter-sm py-[8px] text-label font-medium text-critical sm:px-gutter"
          >
            <AlertTriangle size={14} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0" />
            <span className="font-semibold uppercase tracking-[0.05em]">Allergies</span>
            <span className="min-w-0 break-words">
              <AllergyItems summary={summary} />
            </span>
          </p>
        )}
      </div>
    </div>
  );
}
