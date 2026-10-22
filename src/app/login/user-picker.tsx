"use client";

import { useState } from "react";
import { ChevronRight, Loader2, Search, X } from "lucide-react";
import { loginAs } from "@/app/actions/session";
import { cn } from "@/lib/utils";
import { SubmitButton } from "@/components/ui/submit-button";

export type PickerUser = {
  id: number;
  name: string;
  roleLabel: string;
  scope: string;
  /** Where this login lands. Resolved on the server, passed through as-is. */
  landing: string;
};

/**
 * The profile list with a type-to-filter search. Each card is still its own
 * form posting to the same `loginAs` server action the page always used; this
 * component only adds filtering and a "signing in" state on the clicked card.
 */
export function UserPicker({ users }: { users: PickerUser[] }) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const q = query.trim().toLowerCase();
  const visible = q
    ? users.filter((u) => `${u.name} ${u.roleLabel} ${u.scope}`.toLowerCase().includes(q))
    : users;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative">
        <Search
          size={16}
          strokeWidth={2}
          aria-hidden
          className="pointer-events-none absolute left-[14px] top-1/2 -translate-y-1/2 text-brand-ink-3"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search users or roles..."
          aria-label="Search users or roles"
          aria-controls="login-profiles"
          className="login-focus h-[44px] w-full rounded-[10px] border border-brand-line bg-white pl-[40px] pr-[40px] text-[14px] text-brand-ink placeholder:text-brand-ink-3 hover:border-[#cfd7e0] focus:border-brand-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="login-focus absolute right-[6px] top-1/2 flex h-[32px] w-[32px] -translate-y-1/2 items-center justify-center rounded-[8px] text-brand-ink-3 hover:bg-brand-canvas hover:text-brand-ink"
          >
            <X size={15} strokeWidth={2} />
          </button>
        )}
      </div>

      <p className="sr-only" aria-live="polite">
        {q ? `${visible.length} of ${users.length} profiles shown` : ""}
      </p>

      {/* On desktop the cards sit two to a row and compact on short windows, so
          all of them fit without a scrollbar; overflow stays only as a guard. */}
      <div className="-mx-[4px] mt-[16px] min-h-0 flex-1 overflow-y-auto px-[4px] pb-[4px] pt-[2px]">
        {visible.length === 0 ? (
          <div className="rounded-[12px] border border-dashed border-brand-line px-[20px] py-[32px] text-center">
            <p className="text-[14px] font-medium text-brand-ink">No profiles match “{query.trim()}”</p>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="login-focus mt-[8px] text-[13px] font-medium text-brand-accent hover:underline"
            >
              Show all profiles
            </button>
          </div>
        ) : (
          <ul id="login-profiles" className="flex flex-col gap-[8px] lg:grid lg:grid-cols-2 h-680:gap-[6px]">
            {visible.map((u) => {
              const selected = selectedId === u.id;
              return (
                <li key={u.id}>
                  <form
                    action={loginAs.bind(null, u.id, u.landing)}
                    onSubmit={() => setSelectedId(u.id)}
                  >
                    <SubmitButton
                      unstyled
                      spinner={false}
                      aria-label={`${u.name}, ${u.roleLabel}`}
                      aria-busy={selected || undefined}
                      className={cn(
                        "login-focus group flex min-h-[64px] w-full items-center gap-[14px] rounded-[12px] border bg-white px-[16px] py-[12px] text-left lg:min-h-0 lg:gap-[12px] lg:px-[14px] lg:py-[8px] h-680:py-[6px] h-600:py-[4px]",
                        "hover:border-brand-accent-border hover:bg-brand-accent-soft",
                        selected
                          ? "border-brand-accent-border bg-brand-accent-soft shadow-[inset_3px_0_0_var(--color-brand-accent)]"
                          : "border-brand-line",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full text-[14px] font-semibold lg:h-[36px] lg:w-[36px] h-600:h-[32px] h-600:w-[32px]",
                          selected
                            ? "bg-brand-accent text-white"
                            : "bg-brand-canvas text-brand-navy-2 ring-1 ring-brand-line group-hover:bg-white group-hover:ring-brand-accent-border",
                        )}
                      >
                        {u.name.replace(/^Dr\.\s+|^Sr\.\s+/, "").charAt(0)}
                      </span>

                      <span className="min-w-0 flex-1 lg:flex lg:flex-col">
                        <span className="block truncate text-[15px] font-semibold leading-[20px] tracking-[-0.01em] text-brand-ink">
                          {u.name}
                        </span>
                        <span className="mt-[2px] line-clamp-2 text-[13px] leading-[18px] text-brand-ink-2 sm:block sm:truncate lg:order-2 lg:mt-0 h-860:hidden lg:[main:has(details[open])_&]:hidden">
                          {u.scope}
                        </span>
                        <span
                          aria-hidden
                          className="mt-[4px] block text-[11px] font-semibold uppercase leading-[16px] tracking-[0.06em] text-[#3f5870] sm:hidden lg:order-1 lg:mt-0 lg:block"
                        >
                          {u.roleLabel}
                        </span>
                      </span>

                      <span
                        aria-hidden
                        className="hidden shrink-0 rounded-[6px] border border-[#dde5ee] bg-[#f5f8fb] px-[8px] py-[3px] text-[11px] font-semibold uppercase leading-[16px] tracking-[0.06em] text-[#3f5870] sm:inline-block lg:hidden"
                      >
                        {u.roleLabel}
                      </span>

                      {selected ? (
                        <Loader2
                          size={16}
                          strokeWidth={2}
                          aria-hidden
                          className="shrink-0 animate-spin text-brand-accent"
                        />
                      ) : (
                        <ChevronRight
                          size={16}
                          strokeWidth={2}
                          aria-hidden
                          className="shrink-0 text-[#a3b1bf] transition-transform duration-150 ease-out group-hover:translate-x-[2px] group-hover:text-brand-accent"
                        />
                      )}
                    </SubmitButton>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
