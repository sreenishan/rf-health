"use client";

import { useState } from "react";
import { ChevronRight, Loader2, Search, SearchX, X } from "lucide-react";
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
 * The profile list with a type-to-filter search. Each card is still its own
 * form posting to the same `loginAs` server action the page always used; this
 * component only adds filtering and a "signing in" state on the clicked card.
 *
 * Desktop (lg and up) has no scrollbar at any height down to 600px: the cards
 * sit two to a row and tighten in steps (h-860, h-760, h-680, h-600, defined in
 * globals.css), and the role descriptions only show on tall windows. Below lg
 * the page scrolls as a document and the cards stack in one column.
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
      {/* ── Search ─────────────────────────────────────────────────────── */}
      <div className="relative shrink-0">
        <Search
          size={17}
          strokeWidth={2}
          aria-hidden
          className="pointer-events-none absolute left-[16px] top-1/2 -translate-y-1/2 text-brand-ink-3"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search users or roles..."
          aria-label="Search users or roles"
          aria-controls="login-profiles"
          className={cn(
            "login-focus h-[48px] w-full rounded-[12px] border border-brand-field bg-white pl-[44px] pr-[44px] text-[15px] text-brand-ink shadow-[0_1px_2px_rgb(15_29_43/0.04)] placeholder:text-brand-ink-3",
            "hover:border-brand-field-hover focus:border-brand-accent focus:outline-none [&::-webkit-search-cancel-button]:hidden",
            "lg:h-[46px] lg:text-[14px] h-860:h-[42px] h-680:h-[40px] h-600:h-[38px]",
          )}
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="login-focus absolute right-[7px] top-1/2 flex h-[32px] w-[32px] -translate-y-1/2 items-center justify-center rounded-[8px] text-brand-ink-3 hover:bg-brand-canvas hover:text-brand-ink h-680:h-[28px] h-680:w-[28px]"
          >
            <X size={15} strokeWidth={2} />
          </button>
        )}
      </div>

      <p className="sr-only" aria-live="polite">
        {q ? `${visible.length} of ${users.length} profiles shown` : ""}
      </p>

      {/* ── Profiles ───────────────────────────────────────────────────────
          The 4px gutter keeps each card's focus outline inside the clip; the
          overflow is only a guard, the steps above keep every card in view. */}
      <div className="-mx-[4px] mt-[16px] min-h-0 overflow-y-auto px-[4px] pb-[4px] pt-[2px] lg:mt-[14px] h-860:mt-[12px] h-680:mt-[10px] h-600:mt-[8px]">
        {visible.length === 0 ? (
          <div className="flex flex-col items-center rounded-[14px] border border-dashed border-brand-line bg-brand-canvas/50 px-[20px] py-[28px] text-center h-680:py-[16px]">
            <span
              aria-hidden
              className="flex h-[36px] w-[36px] items-center justify-center rounded-full bg-white text-brand-ink-3 ring-1 ring-brand-line h-680:hidden"
            >
              <SearchX size={17} strokeWidth={1.75} />
            </span>
            <p className="mt-[10px] text-[14px] font-medium text-brand-ink h-680:mt-0">No profiles match “{query.trim()}”</p>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="login-focus mt-[6px] rounded-[6px] text-[13px] font-semibold text-brand-accent hover:underline"
            >
              Show all profiles
            </button>
          </div>
        ) : (
          <ul
            id="login-profiles"
            className="grid grid-cols-1 gap-[10px] lg:auto-rows-fr lg:grid-cols-2 lg:gap-[10px] h-860:gap-[8px] h-680:gap-[6px]"
          >
            {visible.map((u) => {
              const selected = selectedId === u.id;
              return (
                <li key={u.id} className="flex">
                  <form
                    action={loginAs.bind(null, u.id, u.landing)}
                    onSubmit={() => setSelectedId(u.id)}
                    className="flex w-full"
                  >
                    <SubmitButton
                      unstyled
                      spinner={false}
                      aria-label={`${u.name}, ${u.roleLabel}`}
                      aria-busy={selected || undefined}
                      className={cn(
                        "login-focus group relative flex h-full min-h-[68px] w-full items-center gap-[14px] rounded-[14px] border bg-white px-[16px] py-[12px] text-left",
                        "shadow-[0_1px_2px_rgb(15_29_43/0.04)] hover:border-brand-accent-border hover:bg-brand-accent-soft hover:shadow-[var(--shadow-card-hover)]",
                        "lg:min-h-0 lg:gap-[12px] lg:px-[14px] lg:py-[11px] lg:max-xl:gap-[8px] lg:max-xl:px-[11px] h-860:py-[9px] h-760:py-[7px] h-680:py-[6px] h-600:py-[5px]",
                        selected
                          ? "border-brand-accent-border bg-brand-accent-soft shadow-[inset_3px_0_0_var(--color-brand-accent)]"
                          : "border-brand-line",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-[14px] font-semibold tracking-[0.02em]",
                          "lg:h-[40px] lg:w-[40px] h-760:h-[36px] h-760:w-[36px] h-760:text-[13px] h-600:h-[32px] h-600:w-[32px] h-600:text-[12px]",
                          selected
                            ? "bg-brand-accent text-white"
                            : "bg-[#eaf3f5] text-brand-navy-2 ring-1 ring-inset ring-[#d3e3e8] group-hover:bg-white group-hover:text-brand-accent group-hover:ring-brand-accent-border",
                        )}
                      >
                        {initialsOf(u.name)}
                      </span>

                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[15px] font-semibold max-sm:whitespace-normal lg:max-xl:whitespace-normal leading-[20px] tracking-[-0.01em] text-brand-navy lg:max-xl:text-[14px] lg:max-xl:leading-[18px] h-680:text-[14px] h-680:leading-[18px]">
                          {u.name}
                        </span>
                        <span
                          aria-hidden
                          className="mt-[2px] truncate text-[11px] font-semibold uppercase max-sm:whitespace-normal lg:max-xl:whitespace-normal leading-[16px] tracking-[0.08em] text-brand-ink-2 lg:max-xl:text-[10.5px] lg:max-xl:tracking-[0.05em] h-680:mt-[1px]"
                        >
                          {u.roleLabel}
                        </span>
                        {/* What the login can do: on phones, tablets and tall
                            desktop windows; shed first as a desktop window gets
                            shorter, and while the password form is open. */}
                        <span className="mt-[6px] line-clamp-2 text-[13px] leading-[18px] text-brand-ink-2 lg:mt-[4px] lg:line-clamp-1 lg:text-[12.5px] lg:[@media(max-height:960px)]:hidden lg:max-xl:[@media(max-height:1024px)]:hidden h-860:hidden lg:[main:has(details[open])_&]:hidden">
                          {u.scope}
                        </span>
                      </span>

                      <span
                        aria-hidden
                        className={cn(
                          "flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full lg:max-xl:w-[20px] motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out h-680:h-[24px] h-680:w-[24px]",
                          selected
                            ? "text-brand-accent"
                            : "text-[#94a3b8] group-hover:bg-white group-hover:text-brand-accent group-hover:ring-1 group-hover:ring-brand-accent-border motion-safe:group-hover:translate-x-[2px] group-focus-visible:text-brand-accent",
                        )}
                      >
                        {selected ? (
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
        )}
      </div>
    </div>
  );
}
