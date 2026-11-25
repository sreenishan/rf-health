"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertTriangle, BedDouble, CalendarDays, Eye, Phone, Stethoscope, X } from "lucide-react";
import { canAccess } from "@/lib/access";
import { AllergyChip, AllergyItems, BloodGroupChip, allergyState } from "@/components/allergy-status";
import type { AllergySummary } from "@/lib/allergy-list";
import { APPOINTMENT_STATUS, ENCOUNTER_STATUS } from "@/lib/constants";
import { ageSex, cn, fmtDate, fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useFocusTrap } from "@/components/ui/use-focus-trap";

/** Fired by QuickViewButton (detail: patient id) to open the drawer. */
export const QUICK_VIEW_EVENT = "hms:patient-quick-view";

/** The loading lines' widths: a name, a facts line, then the visit rows (Tailwind sees each class literally). */
const SKELETON_LINES = ["w-[60%]", "w-[40%]", "w-[80%]", "w-[70%]", "w-[50%]"];

type Summary = {
  patient: {
    id: number;
    name: string;
    uhid: string;
    age: number;
    sex: string;
    phone: string;
    /** The masked Aadhaar number (XXXX XXXX 1234), null for none on record; absent from an older server. */
    aadhaar?: string | null;
    /** Left out for a role not shown the clinical flags (the billing desk; CLINICAL_FLAG_ROLES). */
    bloodGroup?: string | null;
    allergies?: string | null;
    createdAt: string;
  };
  /** False for a role not shown allergies or the blood group (the billing desk): the server sent neither. */
  clinicalFlags?: boolean;
  /** The allergy list merged with the registration text (consents plan B6). Absent from an older server. */
  allergyList?: AllergySummary;
  location:
    | { kind: "ipd"; ward: string; bed: string; day: number }
    | { kind: "opd"; department: string; status: string }
    | null;
  visits: { id: number; type: string; department: string; status: string; startedAt: string; consultant: string }[];
  /** The latest appointments on record (read only; booking was retired on 17 Nov 2026). */
  appointments: { id: number; slotAt: string; status: string; department: string; consultant: string }[];
};

/**
 * A small eye button beside a patient's name. Opens the drawer without leaving
 * the page. The icon tile stays 28px; padding (cancelled by a negative margin,
 * so rows do not move) gives it a 36px hit area.
 */
export function QuickViewButton({ patientId, name }: { patientId: number; name: string }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent(QUICK_VIEW_EVENT, { detail: patientId }));
      }}
      aria-label={`Quick view: ${name}`}
      title="Quick view"
      className="group/qv -m-[4px] inline-flex shrink-0 rounded-[8px] p-[4px] text-ink-3"
    >
      <span className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] transition-colors duration-150 group-hover/qv:bg-accent-soft group-hover/qv:text-accent">
        <Eye size={15} strokeWidth={1.75} aria-hidden />
      </span>
    </button>
  );
}

/**
 * The patient quick view: a right-hand drawer with the essentials (identity,
 * allergies, where the patient is, recent visits, appointments on record) and a
 * link to the full record. One instance lives in the app shell, which passes
 * the signed-in role so the drawer links only to screens that role may open.
 */
export function PatientQuickView({ role }: { role: string }) {
  const [id, setId] = useState<number | null>(null);
  const [data, setData] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const pathname = usePathname();

  // Focus starts on Close, Tab stays in the drawer, and closing returns focus
  // to the eye button that opened it (when that button is still on the page).
  useFocusTrap(id !== null, drawerRef, { initialFocus: closeRef });

  const close = useCallback(() => {
    setId(null);
    setData(null);
    setFailed(false);
  }, []);

  useEffect(() => {
    const onOpen = (e: Event) => {
      setData(null);
      setFailed(false);
      setId((e as CustomEvent<number>).detail);
    };
    window.addEventListener(QUICK_VIEW_EVENT, onOpen);
    return () => window.removeEventListener(QUICK_VIEW_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (id !== null) close();
    // Navigating away (e.g. "Open Full Record") closes the drawer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (id === null) return;
    const ctrl = new AbortController();
    fetch(`/api/patients/${id}/summary`, { signal: ctrl.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(setData)
      .catch(() => !ctrl.signal.aborted && setFailed(true));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => {
      ctrl.abort();
      document.removeEventListener("keydown", onKey);
    };
  }, [id, close]);

  if (id === null) return null;
  const p = data?.patient;
  const allergies = p?.allergies?.trim();
  // The billing desk is shown no allergy state and no blood group (owner, 13 Nov 2026).
  const flags = data?.clinicalFlags !== false;
  // Always one allergy state (UI-01) for every other role: red strip, "Nil known", or amber "not recorded".
  const allergy = flags ? (data?.allergyList?.state ?? allergyState(allergies)) : null;
  const hasAllergy = allergy === "recorded";
  const editHref = p ? `/patients/${p.id}/edit` : "";
  const updateHref = p && canAccess(role, editHref) ? editHref : undefined;

  return (
    <div className="fixed inset-0 z-50">
      <button type="button" aria-label="Close quick view" tabIndex={-1} onClick={close} className="scrim-in absolute inset-0 bg-scrim/35" />
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Patient quick view"
        className="drawer-in-right absolute inset-y-0 right-0 flex w-[420px] max-w-[100vw] flex-col bg-white shadow-overlay"
      >
        <header className="flex items-center justify-between border-b border-line px-[20px] py-[14px]">
          <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">Patient quick view</p>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            aria-label="Close quick view"
            className="flex h-[36px] w-[36px] items-center justify-center rounded-control text-ink-2 hover:bg-surface-2 hover:text-ink"
          >
            <X size={18} strokeWidth={1.75} aria-hidden />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {failed ? (
            <p className="px-[20px] py-[32px] text-center text-[13px] text-ink-2">
              Unable to load this patient. Close and try again.
            </p>
          ) : !p ? (
            <div aria-busy="true" className="space-y-[12px] px-[20px] py-[20px]">
              <span className="sr-only">Loading</span>
              {/* The shared Skeleton (ui/skeleton): decorative, pulsing only without reduced motion. */}
              {SKELETON_LINES.map((w, i) => (
                <Skeleton key={i} className={cn("h-[14px]", w)} />
              ))}
            </div>
          ) : (
            <>
              <section className="px-[20px] py-[18px]">
                <h2 className="text-[19px] font-semibold leading-[24px] tracking-[-0.015em] text-ink">{p.name}</h2>
                <p className="mt-[6px] flex flex-wrap items-center gap-x-[12px] gap-y-[4px] text-[13px] text-ink-2">
                  <span className="rounded-[6px] border border-line bg-surface-3 px-[7px] py-[1px] font-mono text-[12px] tnum">{p.uhid}</span>
                  <span className="tnum">{ageSex(p.age, p.sex)}</span>
                  {allergy === "none-known" && (
                    <span className="inline-flex items-center gap-[6px]">
                      <span className="text-ink-3">Allergies</span>
                      <AllergyChip allergies={allergies} />
                    </span>
                  )}
                  {allergy === "not-recorded" && <AllergyChip allergies={allergies} updateHref={updateHref} />}
                  {flags && p.bloodGroup && (
                    <span className="inline-flex items-center gap-[6px]">
                      <span className="text-ink-3">Blood</span>
                      <BloodGroupChip group={p.bloodGroup} />
                    </span>
                  )}
                </p>
                <p className="mt-[8px] flex items-center gap-[6px] text-[13px] text-ink-2 tnum">
                  <Phone size={13} strokeWidth={1.75} aria-hidden className="text-ink-3" />
                  {p.phone}
                </p>
                {p.aadhaar !== undefined && (
                  <p data-aadhaar-status className="mt-[4px] text-[13px] text-ink-2 tnum">
                    {p.aadhaar ? `Aadhaar: ${p.aadhaar}` : "Aadhaar: not recorded"}
                  </p>
                )}
                {data.location && (
                  <p
                    className={cn(
                      "mt-[10px] inline-flex items-center gap-[6px] rounded-full border px-[10px] py-[3px] text-[12.5px] font-medium",
                      data.location.kind === "ipd" ? "border-info-border bg-info-soft text-info" : "border-warn-border bg-warn-soft text-warn"
                    )}
                  >
                    {data.location.kind === "ipd" ? (
                      <>
                        <BedDouble size={13} strokeWidth={2} aria-hidden />
                        {data.location.ward} · {data.location.bed} · Day {data.location.day}
                      </>
                    ) : (
                      <>
                        <Stethoscope size={13} strokeWidth={2} aria-hidden />
                        OPD · {data.location.department} · {data.location.status}
                      </>
                    )}
                  </p>
                )}
              </section>

              {hasAllergy && (
                <p role="note" data-allergy-banner className="flex items-center gap-[8px] border-y border-critical-border bg-critical-soft px-[20px] py-[9px] text-[13px] font-medium text-critical">
                  <AlertTriangle size={14} strokeWidth={2.25} aria-hidden className="shrink-0" />
                  <span className="font-semibold uppercase tracking-[0.05em]">Allergies</span>
                  <span className="min-w-0 break-words">
                    {data.allergyList ? <AllergyItems summary={data.allergyList} /> : allergies}
                  </span>
                </p>
              )}

              <Section title="Recent visits" empty="No visits recorded yet.">
                {data.visits.map((v) => (
                  <li key={v.id} className="flex items-start justify-between gap-[12px] px-[20px] py-[10px]">
                    <span className="min-w-0">
                      <span className="block truncate text-[13.5px] font-medium text-ink">
                        <span className="mr-[6px] text-[11px] font-semibold uppercase text-ink-3">{v.type}</span>
                        {v.department}
                      </span>
                      <span className="block truncate text-[12.5px] text-ink-3">{v.consultant}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[12.5px] text-ink-2 tnum">{fmtDate(new Date(v.startedAt))}</span>
                      <span className="block text-[12px] text-ink-3">
                        {ENCOUNTER_STATUS[v.status as keyof typeof ENCOUNTER_STATUS] ?? v.status}
                      </span>
                    </span>
                  </li>
                ))}
              </Section>

              {/* Appointments booked before they were retired (17 Nov 2026): read only, no link. */}
              <Section title="Appointments on record" empty="None on record.">
                {data.appointments.map((a) => {
                  const body = (
                    <>
                      <CalendarDays size={15} strokeWidth={1.75} aria-hidden className="mt-[2px] shrink-0 text-ink-3" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-medium text-ink tnum">{fmtDateTime(new Date(a.slotAt))}</span>
                        <span className="block truncate text-[12.5px] text-ink-3">
                          {a.consultant} · {a.department} · {APPOINTMENT_STATUS[a.status as keyof typeof APPOINTMENT_STATUS] ?? a.status}
                        </span>
                      </span>
                    </>
                  );
                  return (
                    <li key={a.id}>
                      <div className="flex items-start gap-[10px] px-[20px] py-[10px]">{body}</div>
                    </li>
                  );
                })}
              </Section>

              <p className="px-[20px] pb-[20px] pt-[4px] text-[12px] text-ink-3">Registered {fmtDate(new Date(p.createdAt))}</p>
            </>
          )}
        </div>

        {p && (
          <footer className="border-t border-line px-[20px] py-[14px]">
            <Link href={`/patients/${p.id}`} className={cn(buttonVariants({ size: "lg" }), "w-full")}>
              Open Full Record
            </Link>
          </footer>
        )}
      </aside>
    </div>
  );
}

function Section({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <section className="border-t border-line">
      <h3 className="px-[20px] pb-[4px] pt-[14px] text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">{title}</h3>
      {children.length === 0 ? (
        <p className="px-[20px] pb-[14px] text-[13px] text-ink-3">{empty}</p>
      ) : (
        <ul className="divide-y divide-line pb-[6px]">{children}</ul>
      )}
    </section>
  );
}
