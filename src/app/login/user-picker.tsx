"use client";

import { useState } from "react";
import { ArrowRight, CheckCircle2, Loader2 } from "lucide-react";
import { loginAs } from "@/app/actions/session";
import { DEMO_ROLES } from "@/lib/demo-roles";
import { cn } from "@/lib/utils";

export type PickerUser = {
  id: number;
  name: string;
  role: string;
  roleLabel: string;
  /** Where this login lands. Resolved on the server, passed through as-is. */
  landing: string;
};

/**
 * Demo access: one card per seeded login. Each card is its own form posting
 * the existing `loginAs` server action, which signs in and opens that role's
 * own landing screen. While one card is signing in it shows as selected with a
 * spinner, the confirmation is announced, and the other cards are disabled.
 */
export function UserPicker({ users }: { users: PickerUser[] }) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = users.find((u) => u.id === selectedId);

  return (
    <div>
      <ul id="login-profiles" className="grid gap-[10px] sm:grid-cols-2">
        {users.map((u) => {
          const role = DEMO_ROLES[u.role];
          const Icon = role?.icon;
          const isSelected = selectedId === u.id;
          const busy = selectedId !== null;
          return (
            <li key={u.id}>
              <form action={loginAs.bind(null, u.id, u.landing)} onSubmit={() => setSelectedId(u.id)} className="h-full">
                <button
                  type="submit"
                  aria-label={`${u.name}, ${u.roleLabel}`}
                  aria-busy={isSelected || undefined}
                  disabled={busy && !isSelected}
                  className={cn(
                    "login-focus group flex h-full min-h-[76px] w-full items-center gap-[14px] rounded-[14px] border bg-white px-[16px] py-[14px] text-left",
                    "transition-[border-color,box-shadow,background-color] duration-150 ease-out",
                    isSelected
                      ? "border-brand-blue bg-brand-blue-soft shadow-[0_0_0_1px_var(--color-brand-blue)]"
                      : "border-brand-line hover:border-brand-blue-border hover:shadow-[0_6px_16px_-8px_rgb(15_29_43/0.18)]",
                    busy && !isSelected && "opacity-50"
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[10px] border transition-colors duration-150",
                      isSelected
                        ? "border-brand-blue bg-brand-blue text-white"
                        : "border-brand-line bg-brand-canvas text-brand-navy-2 group-hover:border-brand-blue-border group-hover:bg-brand-blue-soft group-hover:text-brand-blue"
                    )}
                  >
                    {Icon && <Icon size={19} strokeWidth={1.75} />}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-semibold leading-[19px] tracking-[-0.01em] text-brand-ink">
                      {role?.title ?? u.roleLabel}
                    </span>
                    {u.name !== role?.title && (
                      <span className="mt-[2px] block truncate text-[12.5px] leading-[17px] text-brand-ink-2">{u.name}</span>
                    )}
                    {role && (
                      <span className="mt-[2px] line-clamp-2 text-[12px] leading-[16px] text-brand-ink-3">{role.summary}</span>
                    )}
                  </span>

                  {isSelected ? (
                    <Loader2 size={17} strokeWidth={2} aria-hidden className="shrink-0 animate-spin text-brand-blue" />
                  ) : (
                    <ArrowRight
                      size={16}
                      strokeWidth={2}
                      aria-hidden
                      className="shrink-0 text-[#a3b1bf] transition-transform duration-150 ease-out group-hover:translate-x-[3px] group-hover:text-brand-blue"
                    />
                  )}
                </button>
              </form>
            </li>
          );
        })}
      </ul>

      <p
        aria-live="polite"
        className={cn(
          "mt-[12px] flex items-center gap-[8px] text-[13px] font-medium text-brand-blue",
          !selected && "sr-only"
        )}
      >
        {selected && (
          <>
            <CheckCircle2 size={15} strokeWidth={2} aria-hidden />
            {DEMO_ROLES[selected.role]?.title ?? selected.roleLabel} demo selected. Opening the workspace…
          </>
        )}
      </p>
    </div>
  );
}
