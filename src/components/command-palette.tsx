"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CornerDownLeft, Search, UserRound } from "lucide-react";
import type { NavItem } from "@/components/sidebar-nav";
import { navIcon } from "@/components/nav-icons";
import { ageSex, cn } from "@/lib/utils";
import { useFocusTrap } from "@/components/ui/use-focus-trap";

type PatientHit = { id: number; name: string; uhid: string; age: number; sex: string; phone: string };
type Item =
  | { kind: "patient"; key: string; href: string; patient: PatientHit }
  | { kind: "nav"; key: string; href: string; label: string; icon: string };

/** Fired by the header search button (and anything else) to open the palette. */
export const OPEN_PALETTE_EVENT = "hms:open-palette";

/**
 * Ctrl+K / Cmd+K: jump to any patient (name, UHID or phone) or any screen in
 * this role's menu. Arrow keys move, Enter opens, Esc closes.
 */
export function CommandPalette({ nav }: { nav: NavItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [patients, setPatients] = useState<PatientHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setPatients([]);
    setActive(0);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    };
  }, []);

  // Focus the search field on open, keep Tab inside the dialog, and give focus
  // back to whatever opened it (header search, Help item, or the page) on close.
  useFocusTrap(open, dialogRef, { initialFocus: inputRef });

  // Patient lookup, debounced; stale responses are ignored.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setPatients([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        const data = res.ok ? await res.json() : { patients: [] };
        setPatients(data.patients ?? []);
      } catch {
        /* aborted or offline: keep the previous list */
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query]);

  const items: Item[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const screens = nav
      .filter((n) => !q || n.label.toLowerCase().includes(q))
      .slice(0, q ? 6 : 8)
      .map((n) => ({ kind: "nav" as const, key: `nav-${n.href}`, href: n.href, label: n.label, icon: n.icon }));
    const people = patients.map((p) => ({ kind: "patient" as const, key: `pt-${p.id}`, href: `/patients/${p.id}`, patient: p }));
    return [...people, ...screens];
  }, [nav, patients, query]);

  useEffect(() => setActive(0), [query, patients.length]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = (item: Item | undefined) => {
    if (!item) return;
    close();
    router.push(item.href);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(items[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };

  if (!open) return null;

  const firstNav = items.findIndex((i) => i.kind === "nav");
  const q = query.trim();

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-[16px] pt-[12vh]" onKeyDown={onKeyDown}>
      {/* Pointer-only scrim (Esc closes from the keyboard). Solid tint, no blur over data. */}
      <button type="button" aria-label="Close search" tabIndex={-1} onClick={close} className="absolute inset-0 bg-scrim/40" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search patients and screens"
        className="relative w-full max-w-[600px] overflow-hidden rounded-card border border-line bg-surface shadow-overlay"
      >
        {/* The input draws no outline of its own (outline-hidden: none on screen, a system outline
            in forced-colours mode), so the search row carries the focus indicator: a 2px teal underline. */}
        <label className="flex items-center gap-[10px] border-b border-line px-[16px] focus-within:shadow-[inset_0_-2px_0_var(--color-focus)]">
          <Search size={18} strokeWidth={2} className="shrink-0 text-ink-3" aria-hidden />
          <span className="sr-only">Search</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search patients by name, UHID or phone, or jump to a screen"
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items[active] ? `palette-${items[active].key}` : undefined}
            className="h-[54px] w-full bg-transparent text-[15px] text-ink placeholder:text-ink-3 focus:outline-hidden"
          />
          <kbd className="hidden shrink-0 rounded-chip border border-line bg-surface-3 px-[6px] py-[1px] text-[11px] text-ink-3 sm:block">
            Esc
          </kbd>
        </label>

        <ul id="palette-list" ref={listRef} role="listbox" className="max-h-[min(60vh,440px)] overflow-y-auto py-[6px]">
          {items.length > 0 && items[0].kind === "patient" && <GroupLabel>Patients</GroupLabel>}
          {items.map((item, i) => (
            <Fragment key={item.key}>
              {i === firstNav && <GroupLabel>{q ? "Screens" : "Go to"}</GroupLabel>}
              <li
                id={`palette-${item.key}`}
                role="option"
                aria-selected={i === active}
                data-index={i}
                onMouseMove={() => setActive(i)}
                onClick={() => go(item)}
                className={cn(
                  "mx-[6px] flex cursor-pointer items-center gap-[12px] rounded-control px-[10px] py-[8px]",
                  i === active ? "bg-accent-soft" : "hover:bg-surface-3"
                )}
              >
                {item.kind === "patient" ? <PatientRow p={item.patient} /> : <NavRow label={item.label} icon={item.icon} />}
                {i === active && <CornerDownLeft size={14} strokeWidth={2} className="shrink-0 text-accent" aria-hidden />}
              </li>
            </Fragment>
          ))}
          {items.length === 0 && (
            <li className="px-[20px] py-[28px] text-center text-[13px] text-ink-3">
              {loading ? "Searching…" : `No patients or screens match "${q}".`}
            </li>
          )}
          {loading && items.length > 0 && <li className="px-[20px] py-[6px] text-[12px] text-ink-3">Searching patients…</li>}
        </ul>

        <footer className="flex items-center gap-[14px] border-t border-line bg-surface-3 px-[16px] py-[8px] text-[11.5px] text-ink-3">
          <span>
            <Key>↑</Key> <Key>↓</Key> move
          </span>
          <span>
            <Key>Enter</Key> open
          </span>
          <span className="ml-auto hidden sm:block">
            <Key>Ctrl</Key> <Key>K</Key> anywhere
          </span>
        </footer>
      </div>
    </div>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <li role="presentation" className="px-[18px] pb-[4px] pt-[8px] text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">
      {children}
    </li>
  );
}

function PatientRow({ p }: { p: PatientHit }) {
  return (
    <>
      <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-ink text-white">
        <UserRound size={15} strokeWidth={2} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold text-ink">{p.name}</span>
        <span className="block truncate font-mono text-[11.5px] text-ink-3">
          {p.uhid} · {ageSex(p.age, p.sex)} · {p.phone}
        </span>
      </span>
    </>
  );
}

function NavRow({ label, icon }: { label: string; icon: string }) {
  const Icon = navIcon(icon);
  return (
    <>
      <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control border border-line bg-surface-3 text-ink-2">
        <Icon size={15} strokeWidth={1.75} aria-hidden />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink">{label}</span>
    </>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-chip border border-line bg-white px-[5px] py-[0.5px] font-sans text-[11px] text-ink-2">{children}</kbd>;
}
