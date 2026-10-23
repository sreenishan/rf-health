"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navIcon } from "@/components/nav-icons";
import { LinkPending } from "@/components/ui/link-pending";
import { cn } from "@/lib/utils";
import { TABS } from "./nav";

/**
 * Left-hand settings rail for the Masters area (desktop only), pinned under
 * the header (84px). The current section is a raised white item with its icon
 * in the accent and aria-current, so it is never shown by colour alone; the
 * others are quiet links that lift on hover. The pressed section shows a
 * spinner while it loads.
 */
export function MastersSideNav() {
  const pathname = usePathname();
  const active =
    [...TABS].sort((a, b) => b.href.length - a.href.length).find(
      (t) => pathname === t.href || pathname.startsWith(t.href + "/")
    )?.href ?? "/masters";

  return (
    <nav aria-label="Masters sections" className="sticky top-[84px]">
      <p className="mb-[8px] px-[12px] text-micro font-semibold uppercase tracking-[0.08em] text-ink-3">Settings</p>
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
                  "group flex h-[38px] items-center gap-[10px] rounded-control px-[12px] text-body motion-safe:transition-colors pointer-coarse:h-[40px]",
                  on
                    ? "bg-surface font-semibold text-ink shadow-card ring-1 ring-line"
                    : "text-ink-2 hover:bg-surface/70 hover:text-ink active:bg-surface"
                )}
              >
                <Icon
                  size={16}
                  strokeWidth={1.75}
                  aria-hidden
                  className={cn("shrink-0", on ? "text-accent" : "text-ink-3 group-hover:text-ink-2")}
                />
                <span className="min-w-0 flex-1 truncate">{t.label}</span>
                <LinkPending id={t.href} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
