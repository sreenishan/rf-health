"use client";

import { useState, useTransition, useRef, useEffect, useId } from "react";
import Link from "next/link";
import { ChevronDown, Check, CircleHelp, KeyRound, LogOut } from "lucide-react";
import { OPEN_HELP_EVENT } from "@/components/header-menus";
import { clearNoteDrafts } from "@/components/note-draft-keeper";
import { clearPrintReturn } from "@/components/print-return";
import { loginAs, logout } from "@/app/actions/session";
import { ROLE_LABEL } from "@/lib/role-labels";
import { cn } from "@/lib/utils";
import { landingFor } from "@/lib/access";
import { SubmitButton } from "@/components/ui/submit-button";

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
 *
 * The user list is a listbox: each entry is a role="option" button (its <li>
 * is role="none"), Up/Down/Home/End move between them, and the current user is
 * aria-selected. Tests and the run-hms skill rely on this listbox + option shape.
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
  const listId = useId();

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
        aria-controls={open && demoMode ? listId : undefined}
        aria-label={`${current.name}, ${ROLE_LABEL[current.role]}. Account menu`}
        className="flex h-[44px] items-center gap-[10px] rounded-control py-[4px] pl-[4px] pr-[6px] text-left transition-colors duration-150 hover:bg-surface-2 active:bg-line focus-visible:rounded-control aria-expanded:bg-surface-2 disabled:pointer-events-none disabled:opacity-50 sm:pr-[8px]"
      >
        <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold text-white">
          {initial(current.name)}
        </span>
        <span className="hidden min-w-0 sm:block">
          <span className="block max-w-[160px] truncate text-label font-semibold text-ink">
            {current.name}
          </span>
          <span className="block max-w-[160px] truncate text-micro text-ink-3">{ROLE_LABEL[current.role]}</span>
        </span>
        <ChevronDown
          size={15}
          strokeWidth={2}
          aria-hidden
          className={cn("text-ink-3 transition-transform duration-150", open && "rotate-180")}
        />
      </button>

      {open && (
        <div className="absolute right-0 top-[calc(100%+8px)] z-40 w-[288px] max-w-[calc(100vw-32px)] overflow-hidden rounded-card border border-line bg-white shadow-[var(--shadow-pop)]">
          <div className="flex items-center gap-[10px] border-b border-line px-[14px] py-[12px]">
            <span aria-hidden className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-ink text-[13px] font-semibold text-white">
              {initial(current.name)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-body font-semibold text-ink">{current.name}</p>
              <p className="truncate text-label text-ink-3">{ROLE_LABEL[current.role]}</p>
            </div>
          </div>
          {demoMode && (
          <p id={`${listId}-label`} className="microlabel px-[14px] pb-[4px] pt-[10px]">
            Switch user
          </p>
          )}
          {demoMode && (
          <ul
            id={listId}
            role="listbox"
            aria-labelledby={`${listId}-label`}
            onKeyDown={(e) => {
              const options = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'));
              const at = options.indexOf(document.activeElement as HTMLElement);
              const next =
                e.key === "ArrowDown" ? Math.min(options.length - 1, at + 1)
                : e.key === "ArrowUp" ? Math.max(0, at - 1)
                : e.key === "Home" ? 0
                : e.key === "End" ? options.length - 1
                : null;
              if (next === null) return;
              e.preventDefault();
              options[next]?.focus();
            }}
            className="max-h-[min(420px,60vh)] overflow-y-auto px-[6px] pb-[6px]"
          >
            {users.map((u) => {
              const selected = u.id === current.id;
              return (
                <li key={u.id} role="none">
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      setOpen(false);
                      // An unsaved note is its author's: it never opens for the next
                      // user; nor does the screen a print would go back to.
                      clearNoteDrafts();
                      clearPrintReturn();
                      start(async () => {
                        void (await loginAs(u.id, landingFor(u.role)));
                      });
                    }}
                    className={cn(
                      "flex w-full items-center gap-[10px] rounded-control px-[8px] py-[7px] text-left transition-colors duration-150 hover:bg-surface-2 active:bg-line focus-visible:rounded-control",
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
                    {selected && <Check size={15} strokeWidth={2.25} aria-hidden className="shrink-0 text-accent" />}
                  </button>
                </li>
              );
            })}
          </ul>
          )}
          <div className="border-t border-line p-[6px]">
            {/* Phones: the header has no room for the Help button, so it lives here. */}
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                window.dispatchEvent(new Event(OPEN_HELP_EVENT));
              }}
              className="flex w-full items-center gap-[10px] rounded-control px-[10px] py-[9px] text-left text-body text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink active:bg-line focus-visible:rounded-control sm:hidden"
            >
              <CircleHelp size={15} strokeWidth={1.75} aria-hidden />
              Help
            </button>
            <Link
              href="/account"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-[10px] rounded-control px-[10px] py-[9px] text-body text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink active:bg-line focus-visible:rounded-control"
            >
              <KeyRound size={15} strokeWidth={1.75} aria-hidden />
              Change password
            </Link>
          </div>
          {/* The shell notes this screen for a print on every submit (capture
              phase, before this handler), so clearing here wins. */}
          <form
            action={logout}
            onSubmit={() => {
              clearNoteDrafts();
              clearPrintReturn();
            }}
            className="border-t border-line p-[6px]"
          >
            <SubmitButton
              unstyled
              className="flex w-full items-center gap-[10px] rounded-control px-[10px] py-[9px] text-body text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink active:bg-line focus-visible:rounded-control"
            >
              <LogOut size={15} strokeWidth={1.75} aria-hidden />
              Sign out
            </SubmitButton>
          </form>
        </div>
      )}
    </div>
  );
}
