"use client";

import { useState, useTransition, useRef, useEffect } from "react";
import Link from "next/link";
import { ChevronDown, Check, KeyRound, LogOut } from "lucide-react";
import { loginAs, logout } from "@/app/actions/session";
import { ROLE_LABEL } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { landingFor } from "@/lib/access";

type U = { id: number; name: string; role: string };

/** First letter of the person's name, skipping a Dr./Sr. title. */
function initial(name: string) {
  return name.replace(/^(Dr|Sr)\.\s+/, "").charAt(0).toUpperCase();
}

/**
 * The header's user menu: who is signed in, change password, sign out. In demo
 * mode it also lists every login for one-click switching, which is what keeps
 * a six-role walkthrough moving; outside demo mode that list is not offered
 * (and the server refuses it anyway).
 */
export function RoleSwitcher({
  users,
  current,
  demoMode = true,
}: {
  users: U[];
  current: U;
  demoMode?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        disabled={pending}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${current.name}, ${ROLE_LABEL[current.role]}. Account menu`}
        className="flex h-[44px] items-center gap-[10px] rounded-[10px] py-[4px] pl-[4px] pr-[8px] text-left hover:bg-surface-2 disabled:opacity-60 sm:pr-[10px]"
      >
        <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-rail text-[13px] font-semibold text-white">
          {initial(current.name)}
        </span>
        <span className="hidden leading-none sm:block">
          <span className="block max-w-[160px] truncate text-[13px] font-semibold text-ink">
            {current.name}
          </span>
          <span className="mt-[4px] block text-[11.5px] text-ink-3">{ROLE_LABEL[current.role]}</span>
        </span>
        <ChevronDown
          size={15}
          strokeWidth={2}
          className={cn("text-ink-3 transition-transform duration-150", open && "rotate-180")}
        />
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-[6px] w-[280px] overflow-hidden rounded-[12px] border border-line bg-white shadow-[var(--shadow-pop)]">
          <div className="border-b border-line px-[14px] py-[12px]">
            <p className="text-[13px] font-semibold text-ink">{current.name}</p>
            <p className="mt-[2px] text-[12px] text-ink-3">{ROLE_LABEL[current.role]}</p>
          </div>
          {demoMode && (
          <p className="px-[14px] pb-[4px] pt-[10px] text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-3">
            Switch user
          </p>
          )}
          {demoMode && (
          <ul role="listbox" aria-label="Switch user" className="max-h-[min(420px,60vh)] overflow-y-auto px-[6px] pb-[6px]">
            {users.map((u) => {
              const selected = u.id === current.id;
              return (
                <li key={u.id}>
                  <button
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      setOpen(false);
                      start(async () => {
                        void (await loginAs(u.id, landingFor(u.role)));
                      });
                    }}
                    className={cn(
                      "flex w-full items-center gap-[10px] rounded-[8px] px-[8px] py-[7px] text-left hover:bg-surface-2",
                      selected && "bg-accent-soft hover:bg-accent-soft"
                    )}
                  >
                    <span className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11.5px] font-semibold text-ink-2 ring-1 ring-line">
                      {initial(u.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-ink">{u.name}</span>
                      <span className="block text-[11.5px] text-ink-3">{ROLE_LABEL[u.role]}</span>
                    </span>
                    {selected && <Check size={15} strokeWidth={2.25} className="shrink-0 text-accent" />}
                  </button>
                </li>
              );
            })}
          </ul>
          )}
          <div className="border-t border-line p-[6px]">
            <Link
              href="/account"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-[10px] rounded-[8px] px-[10px] py-[9px] text-[13px] text-ink-2 hover:bg-surface-2 hover:text-ink"
            >
              <KeyRound size={15} strokeWidth={1.75} />
              Change password
            </Link>
          </div>
          <form action={logout} className="border-t border-line p-[6px]">
            <button
              type="submit"
              className="flex w-full items-center gap-[10px] rounded-[8px] px-[10px] py-[9px] text-[13px] text-ink-2 hover:bg-surface-2 hover:text-ink"
            >
              <LogOut size={15} strokeWidth={1.75} />
              Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
