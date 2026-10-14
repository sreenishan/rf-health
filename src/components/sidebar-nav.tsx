"use client";

import { useState } from "react";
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
  { label: "Front Desk", hrefs: ["/patients", "/appointments", "/follow-ups", "/opd", "/emergency", "/beds"] },
  { label: "Clinical Services", hrefs: ["/surgeries", "/lab", "/radiology", "/pharmacy", "/pharmacy/indents"] },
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
  const tip = useRailTooltip(collapsed);

  return (
    <nav aria-label={`${roleLabel} navigation`} className="flex flex-col gap-[20px]">
      {groupsFor(items, role, roleLabel).map((group, gi) => (
        <div key={group.label} className="px-[16px]">
          {collapsed ? (
            gi > 0 && <div aria-hidden className="mx-auto mb-[12px] h-px w-[28px] bg-rail-line" />
          ) : (
            <div className="mb-[6px] flex items-center gap-[10px] px-[12px]">
              <p className="shrink-0 text-[11px] font-medium uppercase tracking-[0.09em] text-rail-ink-2">{group.label}</p>
              <span aria-hidden className="h-px flex-1 bg-rail-line/70" />
            </div>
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
                    {...tip.props(item.label)}
                    className={cn(
                      "group/nav relative flex h-[44px] items-center gap-[12px] rounded-[8px] text-[14px] leading-none transition-colors duration-150 ease-out",
                      collapsed ? "mx-auto w-[44px] justify-center" : "px-[12px]",
                      isActive
                        ? "bg-rail-accent/[0.12] font-medium text-white"
                        : "text-rail-ink/80 hover:bg-white/[0.045] hover:text-white"
                    )}
                  >
                    {isActive && (
                      <span
                        aria-hidden
                        className="absolute left-0 top-1/2 h-[20px] w-[2px] -translate-y-1/2 rounded-full bg-rail-accent"
                      />
                    )}
                    <Icon
                      size={19}
                      strokeWidth={1.75}
                      aria-hidden
                      className={cn(
                        "shrink-0 transition-colors duration-150",
                        isActive ? "text-rail-accent" : "text-rail-ink-2 group-hover/nav:text-rail-ink"
                      )}
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {tip.node}
    </nav>
  );
}

/**
 * Labels for the collapsed rail. The rail scrolls (overflow hidden sideways),
 * so a tooltip inside it would be clipped; this one is fixed-positioned beside
 * the hovered or focused icon instead. Nothing renders while expanded.
 */
export function useRailTooltip(enabled: boolean) {
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const show = (label: string) => (e: React.SyntheticEvent<HTMLElement>) => {
    if (!enabled) return;
    const r = e.currentTarget.getBoundingClientRect();
    // At 2560px and up the page is CSS-zoomed (globals.css); fixed offsets are
    // zoomed too, so convert the measured rectangle back to layout pixels.
    const z = (document.documentElement as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
    setTip({ label, top: (r.top + r.height / 2) / z, left: (r.right + 10) / z });
  };
  const hide = () => setTip(null);
  return {
    props: (label: string) =>
      enabled ? { onMouseEnter: show(label), onFocus: show(label), onMouseLeave: hide, onBlur: hide } : {},
    node:
      enabled && tip ? (
        <span
          role="tooltip"
          style={{ top: tip.top, left: tip.left }}
          className="pointer-events-none fixed z-50 -translate-y-1/2 whitespace-nowrap rounded-[6px] bg-[#0b1a24] px-[9px] py-[5px] text-[12.5px] font-medium text-white shadow-[0_4px_12px_rgb(0_0_0/0.25)]"
        >
          {tip.label}
        </span>
      ) : null,
  };
}
