"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { navIcon } from "@/components/nav-icons";
import { cn } from "@/lib/utils";

export type NavItem = { href: string; label: string; icon: string };

/**
 * How the desktop rail is laid out (D-38):
 * - "expanded": labels at every width (the user expanded it; cookie "0").
 * - "collapsed": icons at every width (the user collapsed it; cookie "1").
 * - "auto": no saved choice. Icons from 1024 to 1279px, labels from 1280px.
 *   Pure CSS (`xl:` variants), so the server and the browser render the same
 *   markup and nothing changes after hydration.
 * The navigation drawer below 1024px always uses "expanded".
 */
export type RailMode = "expanded" | "collapsed" | "auto";

/**
 * Tailwind's `xl` breakpoint. Media queries use the browser's 16px rem, not
 * the 13px root, so this is 1280px: the width at which an "auto" rail shows
 * its labels.
 */
const RAIL_WIDE_QUERY = "(min-width: 80rem)";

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
  { label: "Front Desk", hrefs: ["/patients", "/calendar", "/follow-ups", "/opd", "/emergency", "/beds"] },
  { label: "Clinical Services", hrefs: ["/surgeries", "/lab", "/radiology", "/pharmacy", "/pharmacy/indents"] },
  // The consents dashboard sits with the records (Phase 8, B6).
  { label: "Finance & Records", hrefs: ["/billing", "/insurance", "/mrd", "/consents"] },
  // Staff and Module Access (step 5a), Assets (step 5b), Inventory Overview (step 5c), Staff Leave (step 5d), All Requests (step 5e) and Payroll (step 5f) sit with Masters.
  { label: "Administration", hrefs: ["/masters", "/staff", "/module-access", "/assets", "/inventory-overview", "/staff-leave", "/staff-requests", "/payroll", "/audit"] },
  // Hospital Operations (0038): Laundry and Housekeeping management.
  { label: "Hospital Operations", hrefs: ["/operations", "/laundry", "/laundry/requests", "/laundry/inventory", "/housekeeping", "/housekeeping/tasks", "/housekeeping/requests", "/operations/reports"] },
  // The administrator's own self-service screens (steps 5d and 5e), as every login has them.
  { label: "Personal", hrefs: ["/leave", "/requests"] },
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

/*
 * Class sets per rail mode, written out in full so Tailwind sees every class
 * in source. "auto" is the icon layout below xl and the labelled one from xl.
 */

/** Group label row ("Front Desk" and its hairline). Not rendered when collapsed. */
const GROUP_LABEL_ROW: Record<Exclude<RailMode, "collapsed">, string> = {
  expanded: "mb-[6px] flex items-center gap-[10px] px-[12px]",
  auto: "mb-[6px] hidden items-center gap-[10px] px-[12px] xl:flex",
};

/**
 * Short divider between groups in icon mode. Not rendered when expanded.
 * 8px in from the group's padding, so its centre is the 44px item's (8 + 14 =
 * 22): a visible rail scrollbar narrows the group, and mx-auto would then
 * pull the divider off the icons' centre line (the items keep their place).
 */
const GROUP_DIVIDER: Record<Exclude<RailMode, "expanded">, string> = {
  collapsed: "ml-[8px] mb-[10px] h-px w-[28px] bg-rail-line",
  auto: "ml-[8px] mb-[10px] h-px w-[28px] bg-rail-line xl:hidden",
};

/** Item box: a full-width row with labels, a 44px square with icons only. */
const ITEM_LAYOUT: Record<RailMode, string> = {
  expanded: "gap-[12px] px-[12px]",
  collapsed: "mx-auto w-[44px] justify-center",
  auto: "mx-auto w-[44px] justify-center xl:mx-0 xl:w-auto xl:justify-start xl:gap-[12px] xl:px-[12px]",
};

const ITEM =
  "group/nav relative flex h-[40px] items-center rounded-control text-body font-medium leading-none pointer-coarse:h-[44px]";
const ITEM_IDLE = "text-rail-ink/80 hover:bg-white/[0.06] hover:text-white active:bg-white/[0.09]";
const ITEM_CURRENT = "bg-rail-accent/[0.12] text-white";

export function SidebarNav({
  items,
  role,
  roleLabel,
  collapsed = false,
  mode,
}: {
  items: NavItem[];
  role: string;
  roleLabel: string;
  /** Two-state switch kept for compatibility; `mode` wins when given. */
  collapsed?: boolean;
  /** The rail layout (D-38). Defaults to "collapsed" or "expanded" from `collapsed`. */
  mode?: RailMode;
}) {
  const rail: RailMode = mode ?? (collapsed ? "collapsed" : "expanded");
  const pathname = usePathname();
  const active = activeItem(items, pathname)?.href;
  const tip = useRailTooltip(rail);

  return (
    <nav aria-label={`${roleLabel} navigation`} className="flex flex-col gap-[18px]">
      {groupsFor(items, role, roleLabel).map((group, gi) => (
        <div key={group.label} className="px-[16px]">
          {rail !== "expanded" && gi > 0 && <div aria-hidden className={GROUP_DIVIDER[rail]} />}
          {rail !== "collapsed" && (
            <div className={GROUP_LABEL_ROW[rail]}>
              <p className="shrink-0 text-micro font-semibold uppercase tracking-[0.08em] text-rail-ink-2">{group.label}</p>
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
                    // Icons only: the label is the link's name. In "auto" the
                    // label stays in the DOM (visually hidden below xl), so the
                    // name is the same at every width.
                    aria-label={rail === "collapsed" ? item.label : undefined}
                    {...tip.props(item.label)}
                    className={cn(ITEM, ITEM_LAYOUT[rail], isActive ? ITEM_CURRENT : ITEM_IDLE)}
                  >
                    {/* The current item is never colour alone: marker bar, ground and aria-current. */}
                    {isActive && (
                      <span
                        aria-hidden
                        className="absolute left-0 top-1/2 h-[20px] w-[3px] -translate-y-1/2 rounded-full bg-rail-accent"
                      />
                    )}
                    <Icon
                      size={18}
                      strokeWidth={1.75}
                      aria-hidden
                      className={cn(
                        "shrink-0 transition-colors duration-150",
                        isActive ? "text-rail-accent" : "text-rail-ink-2 group-hover/nav:text-rail-ink"
                      )}
                    />
                    {/* The label's own 20px line box: with the row's leading-none, truncate would clip descenders. */}
                    {rail === "expanded" && <span className="truncate leading-[20px]">{item.label}</span>}
                    {rail === "auto" && <span className="truncate leading-[20px] max-xl:sr-only">{item.label}</span>}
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
 * Labels for the icon rail. The rail scrolls (overflow hidden sideways), so a
 * tooltip inside it would be clipped; this one is fixed-positioned beside the
 * hovered or keyboard-focused control instead.
 *
 * `when` says when the rail is narrow: `true` or "collapsed" always, "auto"
 * only below 1280px (checked at the moment of hover or focus, so the server
 * and the first client render agree), `false` or "expanded" never.
 */
export function useRailTooltip(when: boolean | RailMode) {
  const [tip, setTip] = useState<{ label: string; top: number; left: number; when: boolean | RailMode } | null>(null);
  const enabled = when === true || when === "collapsed" || when === "auto";
  const show = (label: string, viaFocus: boolean) => (e: React.SyntheticEvent<HTMLElement>) => {
    if (!enabled) return;
    if (when === "auto" && window.matchMedia(RAIL_WIDE_QUERY).matches) return;
    const el = e.currentTarget;
    // Keyboard focus only: a click also focuses, and the pointer already has hover.
    if (viaFocus && !matchesFocusVisible(el)) return;
    const r = el.getBoundingClientRect();
    // At 2560px and up the page is CSS-zoomed (globals.css); fixed offsets are
    // zoomed too, so convert the measured rectangle back to layout pixels.
    const z = (document.documentElement as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
    setTip({ label, top: (r.top + r.height / 2) / z, left: (r.right + 10) / z, when });
  };
  const hide = () => setTip(null);
  return {
    props: (label: string) =>
      enabled ? { onMouseEnter: show(label, false), onFocus: show(label, true), onMouseLeave: hide, onBlur: hide } : {},
    // A tooltip left over from another rail mode (the control changed under it) is not shown.
    node:
      enabled && tip && tip.when === when ? (
        <span
          role="tooltip"
          style={{ top: tip.top, left: tip.left }}
          className="pointer-events-none fixed z-50 -translate-y-1/2 whitespace-nowrap rounded-chip bg-tooltip px-[9px] py-[5px] text-label font-medium text-white shadow-pop"
        >
          {tip.label}
        </span>
      ) : null,
  };
}

function matchesFocusVisible(el: HTMLElement): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    // A browser without :focus-visible: show on every focus, as before.
    return true;
  }
}
