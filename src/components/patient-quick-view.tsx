"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertTriangle, BedDouble, CalendarDays, Eye, Phone, Stethoscope, X } from "lucide-react";
import { APPOINTMENT_STATUS, ENCOUNTER_STATUS } from "@/lib/constants";
import { ageSex, cn, fmtDate, fmtDateTime } from "@/lib/utils";

/** Fired by QuickViewButton (detail: patient id) to open the drawer. */
export const QUICK_VIEW_EVENT = "hms:patient-quick-view";

type Summary = {
  patient: {
    id: number;
    name: string;
    uhid: string;
    age: number;
    sex: string;
    phone: string;
    bloodGroup: string | null;
    allergies: string | null;
    createdAt: string;
  };
  location:
    | { kind: "ipd"; ward: string; bed: string; day: number }
    | { kind: "opd"; department: string; status: string }
    | null;
  visits: { id: number; type: string; department: string; status: string; startedAt: string; consultant: string }[];
  upcoming: { id: number; slotAt: string; status: string; department: string; consultant: string }[];
};

/** A small eye button beside a patient's name. Opens the drawer without leaving the page. */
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
      className="inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] text-ink-3 transition-colors duration-150 hover:bg-accent-soft hover:text-accent"
    >
      <Eye size={15} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

/**
 * The patient quick view: a right-hand drawer with the essentials (identity,
 * allergies, where the patient is, recent visits, next appointments) and a
 * link to the full record. One instance lives in the app shell.
 */
export function PatientQuickView() {
  const [id, setId] = useState<number | null>(null);
  const [data, setData] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const pathname = usePathname();

  const close = useCallback(() => {
    setId(null);
    setData(null);
    setFailed(false);
    (opener.current as HTMLElement | null)?.focus?.();
  }, []);

  useEffect(() => {
    const onOpen = (e: Event) => {
      opener.current = document.activeElement;
      setData(null);
      setFailed(false);
      setId((e as CustomEvent<number>).detail);
    };
    window.addEventListener(QUICK_VIEW_EVENT, onOpen);
    return () => window.removeEventListener(QUICK_VIEW_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (id !== null) close();
    // Navigating away (e.g. "Open full record") closes the drawer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (id === null) return;
    const ctrl = new AbortController();
    fetch(`/api/patients/${id}/summary`, { signal: ctrl.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(setData)
      .catch(() => !ctrl.signal.aborted && setFailed(true));
    requestAnimationFrame(() => closeRef.current?.focus());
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
  const hasAllergy = !!allergies && !/^(nil|none|nkda|no known)/i.test(allergies);

  return (
    <div className="fixed inset-0 z-50">
      <button type="button" aria-label="Close quick view" tabIndex={-1} onClick={close} className="scrim-in absolute inset-0 bg-[rgb(7_24_34/0.35)]" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Patient quick view"
        className="drawer-in-right absolute inset-y-0 right-0 flex w-[420px] max-w-[100vw] flex-col bg-white shadow-[0_8px_32px_rgb(0_0_0/0.2)]"
      >
        <header className="flex items-center justify-between border-b border-line px-[20px] py-[14px]">
          <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">Patient quick view</p>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            aria-label="Close quick view"
            className="flex h-[36px] w-[36px] items-center justify-center rounded-[8px] text-ink-2 hover:bg-surface-2 hover:text-ink"
          >
            <X size={18} strokeWidth={1.75} />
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
              {[60, 40, 80, 70, 50].map((w, i) => (
                <div key={i} className="h-[14px] animate-pulse rounded-[4px] bg-[#e6ebf1]" style={{ width: `${w}%` }} />
              ))}
            </div>
          ) : (
            <>
              <section className="px-[20px] py-[18px]">
                <h2 className="text-[19px] font-semibold leading-[24px] tracking-[-0.015em] text-ink">{p.name}</h2>
                <p className="mt-[6px] flex flex-wrap items-center gap-x-[12px] gap-y-[4px] text-[13px] text-ink-2">
                  <span className="rounded-[6px] border border-line bg-surface-3 px-[7px] py-[1px] font-mono text-[12px] tnum">{p.uhid}</span>
                  <span className="tnum">{ageSex(p.age, p.sex)}</span>
                  {p.bloodGroup && (
                    <span className="rounded-[5px] border border-critical-border bg-critical-soft px-[6px] text-[12px] font-semibold text-critical">
                      {p.bloodGroup}
                    </span>
                  )}
                </p>
                <p className="mt-[8px] flex items-center gap-[6px] text-[13px] text-ink-2 tnum">
                  <Phone size={13} strokeWidth={1.75} aria-hidden className="text-ink-3" />
                  {p.phone}
                </p>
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
                <p role="note" className="flex items-center gap-[8px] border-y border-critical-border bg-critical-soft px-[20px] py-[9px] text-[13px] font-medium text-critical">
                  <AlertTriangle size={14} strokeWidth={2.25} aria-hidden className="shrink-0" />
                  <span className="font-semibold uppercase tracking-[0.05em]">Allergies</span>
                  {allergies}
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

              <Section title="Upcoming appointments" empty="Nothing booked.">
                {data.upcoming.map((a) => (
                  <li key={a.id}>
                    <Link href={`/appointments/${a.id}`} className="flex items-start gap-[10px] px-[20px] py-[10px] hover:bg-surface-3">
                      <CalendarDays size={15} strokeWidth={1.75} aria-hidden className="mt-[2px] shrink-0 text-ink-3" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-medium text-ink tnum">{fmtDateTime(new Date(a.slotAt))}</span>
                        <span className="block truncate text-[12.5px] text-ink-3">
                          {a.consultant} · {a.department} · {APPOINTMENT_STATUS[a.status as keyof typeof APPOINTMENT_STATUS] ?? a.status}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </Section>

              <p className="px-[20px] pb-[20px] pt-[4px] text-[12px] text-ink-3">Registered {fmtDate(new Date(p.createdAt))}</p>
            </>
          )}
        </div>

        {p && (
          <footer className="border-t border-line px-[20px] py-[14px]">
            <Link
              href={`/patients/${p.id}`}
              className="flex h-[40px] w-full items-center justify-center rounded-[8px] bg-accent text-[14px] font-semibold text-white hover:bg-accent-hover"
            >
              Open full record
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
