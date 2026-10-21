"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertOctagon, AlertTriangle, Bell, CheckCircle2, CircleHelp, KeyRound, Printer, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { OPEN_PALETTE_EVENT } from "@/components/command-palette";

/** Fired by the account menu (phones, where the Help button is hidden) to open Help. */
export const OPEN_HELP_EVENT = "hms:open-help";

type Note = { key: string; severity: "critical" | "warn"; text: string; href: string; at: string | null };

/** A header popover: closes on outside click, Escape and route change. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const ICON_BUTTON =
  "relative flex h-[40px] w-[40px] items-center justify-center rounded-[8px] text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink aria-expanded:bg-surface-2 aria-expanded:text-ink";
// Anchored under its button from 640px; on phones the button sits mid-header,
// so the popover is pinned full width (16px insets) just below the 60px header
// instead of running off the left edge.
const POPOVER =
  "absolute right-0 top-[calc(100%+8px)] z-40 w-[340px] max-w-[calc(100vw-32px)] overflow-hidden rounded-[12px] border border-line bg-white shadow-[0_16px_40px_-12px_rgb(15_29_43/0.25)] max-sm:fixed max-sm:inset-x-[16px] max-sm:top-[68px] max-sm:w-auto max-sm:max-w-none";

/**
 * What needs this role's attention, from /api/alerts. Refreshed when opened
 * and every two minutes. Items show UHIDs and bed numbers, never names.
 */
export function NotificationsMenu() {
  const { open, setOpen, ref } = usePopover();
  const [notes, setNotes] = useState<Note[] | null>(null);

  const load = async () => {
    try {
      const res = await fetch("/api/alerts", { cache: "no-store" });
      if (res.ok) setNotes((await res.json()).alerts ?? []);
    } catch {
      /* offline: keep what we have */
    }
  };
  useEffect(() => {
    load();
    // A background tab does not poll (each poll is several queries); coming
    // back to the tab refreshes at once.
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 120_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const count = notes?.length ?? 0;
  const critical = notes?.some((n) => n.severity === "critical") ?? false;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={count ? `Notifications, ${count} need attention` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(!open);
          if (!open) load();
        }}
        className={ICON_BUTTON}
      >
        <Bell size={18} strokeWidth={1.75} aria-hidden />
        {count > 0 && (
          <span
            aria-hidden
            className={cn(
              "absolute right-[5px] top-[5px] flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-[4px] text-[10px] font-semibold leading-none text-white ring-2 ring-white tnum",
              critical ? "bg-critical" : "bg-warn"
            )}
          >
            {count > 9 ? "9+" : count}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className={POPOVER}>
          <div className="flex items-center justify-between border-b border-line px-[16px] py-[12px]">
            <p className="text-[14px] font-semibold text-ink">Notifications</p>
            <span className="text-[12px] text-ink-3">{count ? `${count} to review` : "Up to date"}</span>
          </div>
          {notes === null ? (
            <p className="px-[16px] py-[20px] text-[13px] text-ink-3">Loading…</p>
          ) : count === 0 ? (
            <p className="flex items-center gap-[8px] px-[16px] py-[20px] text-[13px] text-ink-2">
              <CheckCircle2 size={16} strokeWidth={2} className="text-ok" aria-hidden />
              Nothing needs your attention right now.
            </p>
          ) : (
            <ul className="max-h-[360px] divide-y divide-line overflow-y-auto">
              {notes.map((n) => {
                const Icon = n.severity === "critical" ? AlertOctagon : AlertTriangle;
                return (
                  <li key={n.key}>
                    <Link href={n.href} className="flex items-start gap-[10px] px-[16px] py-[11px] hover:bg-surface-3">
                      <Icon
                        size={16}
                        strokeWidth={2}
                        aria-label={n.severity === "critical" ? "Critical" : "Follow up"}
                        className={cn("mt-[1px] shrink-0", n.severity === "critical" ? "text-critical" : "text-warn")}
                      />
                      <span className="min-w-0 flex-1 text-[13px] leading-[18px] text-ink">{n.text}</span>
                      {n.at && <span className="shrink-0 text-[11.5px] text-ink-3 tnum">{ago(n.at)}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Shortcuts and account help, in one small menu. `triggerClassName` can hide
 * the header button (phones); the menu still opens on OPEN_HELP_EVENT.
 * `search`: the patient search (Ctrl+K) is offered, for the roles that may
 * search (canSearchPatients, D-10); otherwise the menu does not mention it.
 */
export function HelpMenu({ triggerClassName, search = true }: { triggerClassName?: string; search?: boolean } = {}) {
  const { open, setOpen, ref } = usePopover();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOpen = () => {
      setOpen(true);
      // Opened from another menu, so take focus into this one.
      requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>("button, a[href]")?.focus());
    };
    window.addEventListener(OPEN_HELP_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_HELP_EVENT, onOpen);
  }, [setOpen]);

  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label="Help" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)} className={cn(ICON_BUTTON, triggerClassName)}>
        <CircleHelp size={18} strokeWidth={1.75} aria-hidden />
      </button>
      {open && (
        <div ref={panelRef} role="dialog" aria-label="Help" className={cn(POPOVER, "w-[300px]")}>
          <p className="border-b border-line px-[16px] py-[12px] text-[14px] font-semibold text-ink">Help</p>
          <ul className="py-[6px] text-[13px]">
            {search && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
                  }}
                  className="flex w-full items-center gap-[10px] px-[16px] py-[9px] text-left text-ink hover:bg-surface-3"
                >
                  <Search size={15} strokeWidth={1.75} className="text-ink-3" aria-hidden />
                  <span className="flex-1">Search patients and screens</span>
                  <kbd className="rounded-[4px] border border-line bg-surface-3 px-[5px] text-[11px] text-ink-3">Ctrl K</kbd>
                </button>
              </li>
            )}
            <li className="flex items-center gap-[10px] px-[16px] py-[9px] text-ink">
              <Printer size={15} strokeWidth={1.75} className="text-ink-3" aria-hidden />
              <span className="flex-1">Print a document</span>
              <kbd className="rounded-[4px] border border-line bg-surface-3 px-[5px] text-[11px] text-ink-3">Ctrl P</kbd>
            </li>
            <li>
              <Link href="/account" className="flex items-center gap-[10px] px-[16px] py-[9px] text-ink hover:bg-surface-3">
                <KeyRound size={15} strokeWidth={1.75} className="text-ink-3" aria-hidden />
                Change your password
              </Link>
            </li>
          </ul>
          <p className="border-t border-line bg-surface-3 px-[16px] py-[10px] text-[11.5px] text-ink-3">
            RF Health · Powered by RAPDFLY
          </p>
        </div>
      )}
    </div>
  );
}

function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
}
