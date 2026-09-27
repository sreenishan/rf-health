"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navIcon } from "@/components/nav-icons";
import { cn } from "@/lib/utils";
import { TABS } from "./nav";

/** Left-hand settings rail for the Masters area (desktop only). */
export function MastersSideNav() {
  const pathname = usePathname();
  const active =
    [...TABS].sort((a, b) => b.href.length - a.href.length).find(
      (t) => pathname === t.href || pathname.startsWith(t.href + "/")
    )?.href ?? "/masters";

  return (
    <nav aria-label="Masters sections" className="sticky top-[84px]">
      <p className="mb-[8px] px-[12px] text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">
        Settings
      </p>
      <ul className="flex flex-col gap-[2px]">
        {TABS.map((t) => {
          const on = active === t.href;
          const Icon = navIcon(t.icon);
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "flex h-[38px] items-center gap-[10px] rounded-[8px] px-[12px] text-[13.5px]",
                  on
                    ? "bg-white font-semibold text-ink shadow-[var(--shadow-card)] ring-1 ring-line"
                    : "text-ink-2 hover:bg-white/70 hover:text-ink"
                )}
              >
                <span className={on ? "text-accent" : "text-ink-3"}>
                  <Icon size={16} strokeWidth={1.75} />
                </span>
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
