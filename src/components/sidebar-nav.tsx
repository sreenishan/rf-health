"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navIcon } from "@/components/nav-icons";
import { cn } from "@/lib/utils";

export type NavItem = { href: string; label: string; icon: string };

/** Longest-prefix match, so /patients/new doesn't also light up /patients. */
export function activeItem(items: NavItem[], pathname: string): NavItem | undefined {
  let best: NavItem | undefined;
  for (const i of items) {
    if ((pathname === i.href || pathname.startsWith(i.href + "/")) && i.href.length > (best?.href.length ?? 0)) {
      best = i;
    }
  }
  return best;
}

/**
 * The administrator sees every module; twelve flat links are hard to scan, so
 * that one menu is shown in labelled groups. Other roles have a short list and
 * keep a single group named after the role. Grouping is presentation only;
 * NAV_BY_ROLE still decides what is reachable.
 */
const ADMIN_GROUPS: { label: string; hrefs: string[] }[] = [
  { label: "Overview", hrefs: ["/dashboard", "/reports"] },
  { label: "Front Desk", hrefs: ["/patients", "/appointments", "/opd", "/beds"] },
  { label: "Clinical Services", hrefs: ["/lab", "/radiology", "/pharmacy"] },
  { label: "Finance & Records", hrefs: ["/billing", "/insurance", "/mrd"] },
  { label: "Administration", hrefs: ["/masters", "/audit"] },
];

function groupsFor(items: NavItem[], role: string, roleLabel: string) {
  if (role !== "admin") return [{ label: roleLabel, items }];
  const used = new Set<string>();
  const groups = ADMIN_GROUPS.map((g) => ({
    label: g.label,
    items: items.filter((i) => g.hrefs.includes(i.href) && !used.has(i.href) && used.add(i.href)),
  })).filter((g) => g.items.length > 0);
  const rest = items.filter((i) => !used.has(i.href));
  return rest.length ? [...groups, { label: "More", items: rest }] : groups;
}

export function SidebarNav({
  items,
  role,
  roleLabel,
  collapsed = false,
}: {
  items: NavItem[];
  role: string;
  roleLabel: string;
  collapsed?: boolean;
}) {
  const pathname = usePathname();
  const active = activeItem(items, pathname)?.href;

  return (
    <nav aria-label={`${roleLabel} navigation`} className="flex flex-col gap-[14px]">
      {groupsFor(items, role, roleLabel).map((group) => (
        <div key={group.label} className={collapsed ? "px-[16px]" : "px-[14px]"}>
          {collapsed ? (
            <div aria-hidden className="mx-auto mb-[8px] h-px w-[24px] bg-rail-line first:hidden" />
          ) : (
            <p className="mb-[6px] px-[10px] text-[10.5px] font-semibold uppercase tracking-[0.1em] text-rail-ink-2">
              {group.label}
            </p>
          )}
          <ul className="flex flex-col gap-[2px]">
            {group.items.map((item) => {
              const isActive = active === item.href;
              const Icon = navIcon(item.icon);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    aria-label={collapsed ? item.label : undefined}
                    title={collapsed ? item.label : undefined}
                    className={cn(
                      "relative flex h-[36px] items-center gap-[12px] rounded-[8px] text-[13.5px] leading-none",
                      collapsed ? "w-[40px] justify-center" : "px-[10px]",
                      isActive
                        ? "bg-[rgb(127_180_240/0.14)] font-semibold text-white"
                        : "text-rail-ink/85 hover:bg-rail-2 hover:text-white"
                    )}
                  >
                    {isActive && (
                      <span
                        aria-hidden
                        className={cn(
                          "absolute top-1/2 h-[18px] w-[3px] -translate-y-1/2 rounded-r-full bg-rail-accent",
                          collapsed ? "-left-[16px]" : "-left-[14px]"
                        )}
                      />
                    )}
                    <span className={isActive ? "text-rail-accent" : "text-rail-ink-2"}>
                      <Icon size={18} strokeWidth={isActive ? 2 : 1.75} />
                    </span>
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
