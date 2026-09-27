import Link from "next/link";
import { AlertTriangle, CalendarDays, MapPin, Phone } from "lucide-react";
import type { Patient } from "@/lib/db";
import { ageSex, fmtDate } from "@/lib/utils";

/**
 * The identity banner at the top of every patient-context screen: profile,
 * consultation, ward view, billing. Shared so the same patient reads
 * identically wherever staff encounter them, like the header of an EMR.
 *
 * Allergies are rendered in the critical tone: it is the one clinical fact on
 * this bar that changes what a doctor is allowed to do.
 */
export function PatientHeader({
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

  const allergies = patient.allergies?.trim();
  const hasAllergy = !!allergies && !/^(nil|none|nkda|no known)/i.test(allergies);
  const initials = patient.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  return (
    <div className="mb-[20px] overflow-hidden rounded-[12px] border border-line bg-white shadow-[var(--shadow-card)]">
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
            </div>
            <dl className="mt-[6px] flex flex-wrap items-center gap-x-[16px] gap-y-[4px] text-[12.5px] text-ink-3">
              <div className="flex items-center gap-[6px]">
                <dt className="sr-only">Age and sex</dt>
                <dd className="font-medium text-ink-2 tnum">{ageSex(patient.age, patient.sex)}</dd>
              </div>
              {patient.bloodGroup && (
                <div className="flex items-center gap-[6px]">
                  <dt>Blood</dt>
                  <dd className="rounded-[5px] border border-critical-border bg-critical-soft px-[6px] text-[12px] font-semibold text-critical">
                    {patient.bloodGroup}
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
