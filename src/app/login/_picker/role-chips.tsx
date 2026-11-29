"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { loginAs } from "@/app/actions/session";
import { cn } from "@/lib/utils";
import { SubmitButton } from "@/components/ui/submit-button";
import { ROLE_TONE, type ChipRole } from "./roles";

export type ChipUser = {
  id: number;
  name: string;
  /** A short second line: the specialty for a doctor, the department for staff, nothing otherwise. */
  detail: string | null;
  /** Where this login lands. Resolved on the server, passed through as-is. */
  landing: string;
};

export type RoleGroup = {
  role: ChipRole;
  roleLabel: string;
  scope: string;
  users: ChipUser[];
};

/** Two-letter initials for the avatar; an honorific ("Dr.", "Sr.") is skipped. */
function initialsOf(name: string): string {
  const words = name
    .replace(/^(Dr|Sr|Mr|Mrs|Ms)\.\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const first = words[0]?.charAt(0) ?? "";
  const last = words.length > 1 ? words[words.length - 1].charAt(0) : "";
  return (first + last).toUpperCase();
}

/**
 * Quick sign-in (demo mode only; the page renders this only then, and
 * `loginAs` refuses it otherwise): one coloured chip per role, in a wrapping
 * row. A chip is a disclosure button (aria-expanded, aria-controls) that opens
 * a list of that role's demo logins beneath the row; each login is its own
 * form posting the same `loginAs` action the page always used, so picking one
 * signs in with one click.
 *
 * Keyboard and screen reader: opening a chip moves focus to its first login;
 * Up, Down, Home and End move between the logins; Escape closes the list and
 * returns focus to its chip; focus leaving the chips, or a click outside,
 * closes it too. One list is open at a time. Each login's accessible name is
 * "<name>, <role>", which the end-to-end helpers look for.
 */
export function RoleChips({ groups }: { groups: RoleGroup[] }) {
  const [open, setOpen] = useState<ChipRole | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const chipRefs = useRef(new Map<ChipRole, HTMLButtonElement>());
  const baseId = useId();
  const panelId = `${baseId}-logins`;

  const openRef = useRef<ChipRole | null>(null);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const close = useCallback((returnFocus: boolean) => {
    const current = openRef.current;
    setOpen(null);
    if (returnFocus && current) chipRefs.current.get(current)?.focus();
  }, []);

  // Opening a chip moves focus to its first login.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>("[data-profile]")?.focus();
  }, [open]);

  // A click outside, or Escape anywhere, closes the open list.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  const group = groups.find((g) => g.role === open) ?? null;

  return (
    <div
      ref={rootRef}
      className="relative"
      onBlur={(e) => {
        // Tabbing out of the chips and the open list closes it.
        if (open && !e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(null);
      }}
    >
      <ul className="flex flex-wrap gap-[8px]" aria-label="Roles">
        {groups.map((g) => {
          const expanded = open === g.role;
          const tone = ROLE_TONE[g.role];
          return (
            <li key={g.role}>
              <button
                type="button"
                ref={(el) => {
                  if (el) chipRefs.current.set(g.role, el);
                  else chipRefs.current.delete(g.role);
                }}
                data-role-chip={g.role}
                data-role-label={g.roleLabel}
                aria-expanded={expanded}
                aria-controls={expanded ? panelId : undefined}
                aria-label={`${g.roleLabel}: ${g.users.length} demo ${g.users.length === 1 ? "login" : "logins"}`}
                onClick={() => setOpen(expanded ? null : g.role)}
                className={cn(
                  "login-focus inline-flex h-[44px] items-center gap-[8px] rounded-full border pl-[14px] pr-[10px] text-[14px] font-semibold leading-none sm:h-[38px] sm:pl-[12px] sm:pr-[8px] sm:text-[13px]",
                  "motion-safe:transition-[color,background-color,box-shadow,transform] motion-safe:duration-150 hover:-translate-y-px hover:shadow-[var(--shadow-card-hover)] motion-reduce:hover:translate-y-0",
                  expanded ? tone.open : tone.rest,
                )}
              >
                <span aria-hidden className={cn("h-[7px] w-[7px] shrink-0 rounded-full", expanded ? "bg-white" : tone.dot)} />
                <span>{g.roleLabel}</span>
                <span
                  aria-hidden
                  className={cn(
                    "flex h-[20px] min-w-[20px] items-center justify-center rounded-full px-[5px] text-[11px] font-semibold tabular-nums",
                    expanded ? "bg-white/20 text-white" : "bg-white/80",
                  )}
                >
                  {g.users.length}
                </span>
                <ChevronDown
                  size={14}
                  strokeWidth={2.25}
                  aria-hidden
                  className={cn("shrink-0 motion-safe:transition-transform motion-safe:duration-150", expanded && "rotate-180")}
                />
              </button>
            </li>
          );
        })}
      </ul>

      {group && (
        <div
          ref={panelRef}
          id={panelId}
          role="group"
          aria-labelledby={`${panelId}-title`}
          className="absolute inset-x-0 top-[calc(100%+8px)] z-20 overflow-hidden rounded-[14px] border border-brand-line bg-white shadow-[var(--shadow-pop)]"
        >
          <div className="border-b border-brand-line px-[14px] py-[10px]">
            <p id={`${panelId}-title`} className="text-[13px] font-semibold text-brand-ink">
              {group.roleLabel}
              <span className="font-normal text-brand-ink-2"> · pick a login</span>
            </p>
            <p className="mt-[2px] text-[12px] leading-[16px] text-brand-ink-2">{group.scope}</p>
          </div>
          <ul
            aria-label={`${group.roleLabel} demo logins`}
            className="max-h-[min(320px,50vh)] overflow-y-auto p-[6px]"
            onKeyDown={(e) => {
              const options = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-profile]"));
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
          >
            {group.users.map((u) => {
              const pending = pendingId === u.id;
              return (
                <li key={u.id}>
                  <form action={loginAs.bind(null, u.id, u.landing)} onSubmit={() => setPendingId(u.id)}>
                    <SubmitButton
                      unstyled
                      spinner={false}
                      data-profile
                      aria-label={`${u.name}, ${group.roleLabel}`}
                      aria-busy={pending || undefined}
                      className="login-focus group flex w-full items-center gap-[12px] rounded-[10px] px-[10px] py-[8px] text-left hover:bg-brand-canvas focus-visible:bg-brand-canvas"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ring-1 ring-inset",
                          ROLE_TONE[group.role].avatar,
                        )}
                      >
                        {initialsOf(u.name)}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[14px] font-semibold leading-[20px] text-brand-ink">{u.name}</span>
                        {u.detail && <span className="truncate text-[12px] leading-[16px] text-brand-ink-2">{u.detail}</span>}
                      </span>
                      <span aria-hidden className="shrink-0 text-brand-ink-3 group-hover:text-brand-accent">
                        {pending ? (
                          <Loader2 size={16} strokeWidth={2} className="motion-safe:animate-spin" />
                        ) : (
                          <ChevronRight size={16} strokeWidth={2} />
                        )}
                      </span>
                    </SubmitButton>
                  </form>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
