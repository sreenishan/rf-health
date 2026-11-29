"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertOctagon, AlertTriangle, Bell, CheckCircle2, CircleHelp, Info, KeyRound, Printer, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { OPEN_PALETTE_EVENT } from "@/components/command-palette";

/** Fired by the account menu (phones, where the Help button is hidden) to open Help. */
export const OPEN_HELP_EVENT = "hms:open-help";

/** "info": a report (the day-end collections), shown in a neutral style; it never turns the badge amber or red. */
type Note = { key: string; severity: "critical" | "warn" | "info"; text: string; href: string; at: string | null };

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

/**
 * The header's square icon control (menu, search, notifications, help): 40px
 * so it is a comfortable tap target, quiet until hovered, a step darker while
 * pressed, and held in the hover state while its menu is open.
 */
export const HEADER_ICON_BUTTON =
  "relative flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-control text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink active:bg-line focus-visible:rounded-control aria-expanded:bg-surface-2 aria-expanded:text-ink disabled:pointer-events-none disabled:opacity-50";
const ICON_BUTTON = HEADER_ICON_BUTTON;
// Anchored under its button from 640px; on phones the button sits mid-header,
// so the popover is pinned full width (16px insets) just below the 60px header
// instead of running off the left edge.
const POPOVER =
  "absolute right-0 top-[calc(100%+8px)] z-40 w-[360px] max-w-[calc(100vw-32px)] overflow-hidden rounded-card border border-line bg-white shadow-[var(--shadow-pop)] max-sm:fixed max-sm:inset-x-[16px] max-sm:top-[68px] max-sm:w-auto max-sm:max-w-none";
/** A popover's title row: the name at the left, a short status at the right. */
const POPOVER_HEAD = "flex min-h-[48px] items-center justify-between gap-[12px] border-b border-line px-[16px] py-[12px]";
/** A full-width row inside a popover: inset focus ring so the clip cannot cut it. */
const POPOVER_ROW =
  "focus-inset flex w-full items-center gap-[10px] px-[16px] py-[10px] text-left text-body text-ink transition-colors duration-150 hover:bg-surface-3 active:bg-surface-2";
const KBD = "shrink-0 rounded-chip border border-line bg-surface-3 px-[6px] py-[1px] font-sans text-micro font-medium text-ink-3";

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
  const criticalCount = notes?.filter((n) => n.severity === "critical").length ?? 0;
  const critical = criticalCount > 0;
  const onlyInfo = count > 0 && (notes ?? []).every((n) => n.severity === "info");

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        // Starts with "Notifications" (tests find it by that prefix); a critical
        // item is said in words, not left to the badge's red.
        aria-label={
          count ? `Notifications, ${count} need attention${critical ? `, ${criticalCount} critical` : ""}` : "Notifications"
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        title={count ? `${count} to review${critical ? `, ${criticalCount} critical` : ""}` : "Notifications"}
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
              "absolute right-[4px] top-[4px] flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-[4px] text-[10px] font-semibold leading-none ring-2 ring-white tnum",
              critical ? "bg-critical text-white" : onlyInfo ? "bg-info text-white" : "bg-warn text-white"
            )}
          >
            {count > 9 ? "9+" : count}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className={POPOVER}>
          <div className={POPOVER_HEAD}>
            <p className="text-card-title font-semibold text-ink">Notifications</p>
            <span className="flex items-center gap-[6px] text-label text-ink-3 tnum">
              {critical && (
                <span className="inline-flex items-center gap-[4px] rounded-chip bg-critical-soft px-[6px] py-[1px] text-micro font-semibold text-critical">
                  <AlertOctagon size={12} strokeWidth={2.25} aria-hidden />
                  {criticalCount} critical
                </span>
              )}
              {count ? `${count} to review` : "Up to date"}
            </span>
          </div>
          {notes === null ? (
            // Static placeholder rows (no shimmer) while the first load runs.
            <div aria-busy="true" className="px-[16px] py-[14px]">
              <p className="sr-only">Loading…</p>
              <div aria-hidden className="space-y-[12px]">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-start gap-[10px]">
                    <span className="h-[28px] w-[28px] shrink-0 rounded-chip bg-surface-2" />
                    <span className="flex-1 space-y-[6px] pt-[2px]">
                      <span className="block h-[10px] w-[85%] rounded-full bg-surface-2" />
                      <span className="block h-[10px] w-[55%] rounded-full bg-surface-2" />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : count === 0 ? (
            <p className="flex items-center gap-[10px] px-[16px] py-[18px] text-body text-ink-2">
              <span className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-chip bg-ok-soft text-ok">
                <CheckCircle2 size={16} strokeWidth={2} aria-hidden />
              </span>
              Nothing needs your attention right now.
            </p>
          ) : (
            // Short list, capped so the popover never outgrows the window.
            <ul className="max-h-[min(400px,calc(100dvh-140px))] divide-y divide-line overflow-y-auto overscroll-contain">
              {notes.map((n) => {
                const crit = n.severity === "critical";
                const info = n.severity === "info";
                const Icon = crit ? AlertOctagon : info ? Info : AlertTriangle;
                return (
                  <li key={n.key}>
                    <Link
                      href={n.href}
                      className="focus-inset flex items-start gap-[10px] px-[16px] py-[11px] transition-colors duration-150 hover:bg-surface-3 active:bg-surface-2"
                    >
                      <span
                        className={cn(
                          "flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-chip",
                          crit ? "bg-critical-soft text-critical" : info ? "bg-info-soft text-info" : "bg-warn-soft text-warn"
                        )}
                      >
                        <Icon size={15} strokeWidth={2} aria-label={crit ? "Critical" : info ? "Report" : "Follow up"} />
                      </span>
                      <span className="min-w-0 flex-1 pt-[4px] text-body text-ink">{n.text}</span>
                      {n.at && <span className="shrink-0 pt-[5px] text-micro text-ink-3 tnum">{ago(n.at)}</span>}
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
          <p className={cn(POPOVER_HEAD, "text-card-title font-semibold text-ink")}>Help</p>
          <ul className="py-[6px]">
            {search && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
                  }}
                  className={POPOVER_ROW}
                >
                  <Search size={15} strokeWidth={1.75} className="shrink-0 text-ink-3" aria-hidden />
                  <span className="flex-1">Search patients and screens</span>
                  <kbd className={KBD}>Ctrl K</kbd>
                </button>
              </li>
            )}
            <li className="flex items-center gap-[10px] px-[16px] py-[10px] text-body text-ink">
              <Printer size={15} strokeWidth={1.75} className="shrink-0 text-ink-3" aria-hidden />
              <span className="flex-1">Print a document</span>
              <kbd className={KBD}>Ctrl P</kbd>
            </li>
            <li>
              <Link href="/account" className={POPOVER_ROW}>
                <KeyRound size={15} strokeWidth={1.75} className="shrink-0 text-ink-3" aria-hidden />
                Change your password
              </Link>
            </li>
          </ul>
          <p className="border-t border-line bg-surface-3 px-[16px] py-[10px] text-micro text-ink-3">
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
