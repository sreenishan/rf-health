"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, Search, X } from "lucide-react";
import { SidebarNav, type NavItem, type RailMode, activeItem, useRailTooltip } from "@/components/sidebar-nav";
import { RoleSwitcher } from "@/components/role-switcher";
import { ResetButton } from "@/components/reset-button";
import { PublicDemoBanner } from "@/components/public-demo-banner";
import { cn } from "@/lib/utils";
import { SIDEBAR_COOKIE } from "@/lib/shell";
import { Toaster } from "@/components/toaster";
import { CommandPalette, OPEN_PALETTE_EVENT } from "@/components/command-palette";
import { HEADER_ICON_BUTTON, HelpMenu, NotificationsMenu } from "@/components/header-menus";
import { PatientQuickView } from "@/components/patient-quick-view";
import { RememberPrintReturn } from "@/components/print-return";
import { useFocusTrap } from "@/components/ui/use-focus-trap";
import { canSearchPatients } from "@/lib/access";
import type { Flash } from "@/lib/flash";

type U = { id: number; name: string; role: string };
type Hospital = { name: string; tagline: string; logoUrl: string };

/**
 * The saved rail choice (SIDEBAR_COOKIE, read on the server) as a rail mode:
 * true ("1") collapsed, false ("0") expanded, null (no saved choice) auto,
 * which is icons from 1024 to 1279px and labels from 1280px (D-38).
 */
function railModeFrom(initialCollapsed: boolean | null | undefined): RailMode {
  return initialCollapsed === true ? "collapsed" : initialCollapsed === false ? "expanded" : "auto";
}

/*
 * Class sets per rail mode, written out in full so Tailwind sees every class
 * in source. "auto" is the icon rail below xl and the labelled rail from xl.
 */

/** Desktop rail width. */
const RAIL_WIDTH: Record<RailMode, string> = {
  expanded: "w-[280px]",
  collapsed: "w-[76px]",
  auto: "w-[76px] xl:w-[280px]",
};

/** Content column offset: the rail is fixed, so the column makes room for it. */
const CONTENT_OFFSET: Record<RailMode, string> = {
  expanded: "lg:pl-[280px]",
  collapsed: "lg:pl-[76px]",
  auto: "lg:pl-[76px] xl:pl-[280px]",
};

const BRAND_ROW: Record<RailMode, string> = {
  expanded: "px-[20px]",
  collapsed: "justify-center px-0",
  auto: "justify-center px-0 xl:justify-start xl:px-[20px]",
};

/** "RF HEALTH" and the hospital name beside the mark. Not rendered when collapsed. */
const BRAND_WORDS: Record<Exclude<RailMode, "collapsed">, string> = {
  expanded: "min-w-0",
  auto: "hidden min-w-0 xl:block",
};

const FOOTER: Record<RailMode, string> = {
  expanded: "px-[16px]",
  collapsed: "flex flex-col items-center gap-[6px]",
  auto: "flex flex-col items-center gap-[6px] xl:block xl:px-[16px]",
};

/** "Powered by RAPDFLY" with the environment line. Not rendered when collapsed. */
const POWERED_FULL: Record<Exclude<RailMode, "collapsed">, string> = {
  expanded: "mb-[6px] flex items-center gap-[10px] px-[12px] py-[6px]",
  auto: "mb-[6px] hidden items-center gap-[10px] px-[12px] py-[6px] xl:flex",
};

/** The RAPDFLY logo alone, for the icon rail. Not rendered when expanded. */
const POWERED_LOGO: Record<Exclude<RailMode, "expanded">, string> = {
  collapsed: "flex h-[40px] w-[40px] items-center justify-center",
  auto: "flex h-[40px] w-[40px] items-center justify-center xl:hidden",
};

/** Hover and press grounds shared by the rail's own buttons. */
const RAIL_BUTTON_STATES = "text-rail-ink-2 hover:bg-white/[0.06] hover:text-white active:bg-white/[0.09]";

/**
 * Client half of the shell: the desktop rail (expanded, collapsed or auto,
 * D-38; a choice is remembered in a cookie), the mobile navigation drawer, and
 * the header. Everything below 1024px navigates through the drawer.
 */
export function ShellFrame({
  nav,
  allNav,
  role,
  roleLabel,
  user,
  users,
  hospital,
  initialCollapsed,
  flash,
  demoMode,
  canReset,
  publicDemo = false,
  children,
}: {
  nav: NavItem[];
  allNav: NavItem[];
  role: string;
  roleLabel: string;
  user: U;
  users: U[];
  hospital: Hospital;
  /**
   * The saved rail choice: true (collapsed), false (expanded), or null when
   * there is none, so the rail follows the window (icons from 1024 to 1279px,
   * labels from 1280px).
   */
  initialCollapsed: boolean | null;
  flash: Flash | null;
  demoMode: boolean;
  /** False on the live site: Reset Demo would wipe production. False on the public demo too: it resets nightly. */
  canReset: boolean;
  /** The public demo (HMS_PUBLIC_DEMO=1): the "Demo environment" banner above the header. */
  publicDemo?: boolean;
  children: React.ReactNode;
}) {
  const [mode, setMode] = useState<RailMode>(() => railModeFrom(initialCollapsed));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = usePathname();
  // Patient search (Ctrl+K and the header search box) is the register roles' (D-10).
  const search = canSearchPatients(role);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);

  // A modal drawer: focus starts on its close button, Tab stays inside, and
  // closing it hands focus back to the menu button that opened it.
  useFocusTrap(drawerOpen, drawerRef, { initialFocus: drawerCloseRef, returnFocus: menuButtonRef });

  // Close the drawer whenever the route changes.
  useEffect(() => setDrawerOpen(false), [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOpen(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  // An explicit choice replaces "auto" and is remembered (same cookie as before).
  const chooseRail = (next: "expanded" | "collapsed") => {
    setMode(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next === "collapsed" ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  };

  const current = activeItem(nav, pathname) ?? activeItem(allNav, pathname);

  return (
    <div className="min-h-dvh bg-surface-2">
      {/* Keyboard users skip the sidebar and header straight to the page. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-1/2 focus:top-[64px] focus:-translate-x-1/2 focus:z-[70] focus:rounded-control focus:border focus:border-line focus:bg-surface focus:px-[14px] focus:py-[10px] focus:text-body-sm focus:font-semibold focus:text-accent focus:shadow-pop"
      >
        Skip to content
      </a>

      {/* ── Desktop sidebar ──────────────────────────────────────────────── */}
      <aside
        id="app-sidebar"
        data-app-sidebar
        data-rail={mode}
        aria-label="Primary"
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden flex-col bg-rail text-rail-ink transition-[width] duration-200 ease-emphasized motion-reduce:transition-none lg:flex",
          RAIL_WIDTH[mode]
        )}
      >
        <SidebarBody
          demoMode={demoMode}
          nav={nav}
          role={role}
          roleLabel={roleLabel}
          hospital={hospital}
          mode={mode}
          footer={<RailToggle mode={mode} onChoose={chooseRail} />}
        />
      </aside>

      {/* ── Mobile / tablet drawer (rendered only while open) ────────────── */}
      {drawerOpen && (
        <div ref={drawerRef} className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          {/* Pointer-only scrim: the close button inside the drawer is the keyboard route. */}
          <button
            type="button"
            aria-label="Close navigation"
            tabIndex={-1}
            onClick={() => setDrawerOpen(false)}
            className="scrim-in absolute inset-0 bg-scrim/50"
          />
          <aside
            data-app-sidebar
            className="drawer-in absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col bg-rail text-rail-ink shadow-overlay"
          >
            <SidebarBody
              demoMode={demoMode}
              nav={nav}
              role={role}
              roleLabel={roleLabel}
              hospital={hospital}
              mode="expanded"
              headerAction={
                <button
                  ref={drawerCloseRef}
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation"
                  className="flex h-[40px] w-[40px] items-center justify-center rounded-control text-rail-ink-2 hover:bg-white/[0.06] hover:text-white"
                >
                  <X size={18} strokeWidth={1.75} aria-hidden />
                </button>
              }
            />
          </aside>
        </div>
      )}

      {/* ── Header + content ─────────────────────────────────────────────── */}
      <div
        className={cn(
          "flex min-h-dvh min-w-0 flex-col transition-[padding] duration-200 ease-emphasized motion-reduce:transition-none",
          CONTENT_OFFSET[mode]
        )}
      >
        {/* In the flow above the sticky header, so it scrolls away and never covers it. */}
        {publicDemo && <PublicDemoBanner />}
        <header
          data-app-header
          className="sticky top-0 z-20 border-b border-line bg-white"
        >
          {/* One 60px row (pages pin sticky panels at 68px, so the height is
              fixed): navigation and breadcrumb at the left, the search field
              centred in the free space, then the utilities and the account. */}
          <div className="mx-auto flex h-[60px] w-full max-w-[1680px] items-center gap-[8px] min-[2400px]:max-w-[2000px] px-[16px] sm:gap-[12px] sm:px-[24px] xl:px-[32px]">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation"
              aria-expanded={drawerOpen}
              className={cn(HEADER_ICON_BUTTON, "-ml-[6px] shrink-0 lg:hidden")}
            >
              <Menu size={20} strokeWidth={1.75} aria-hidden />
            </button>

            {/* Where am I: role, then section. The page title itself lives in
                the page header below, so it is never said twice at the same size. */}
            <nav aria-label="Breadcrumb" className="min-w-0 flex-1 xl:flex-none">
              <ol className="flex min-w-0 items-center gap-[4px] text-label">
                <li className="hidden shrink-0 text-ink-3 sm:block">{roleLabel}</li>
                {current && (
                  <>
                    <li aria-hidden className="hidden shrink-0 text-line-2 sm:block">
                      <ChevronRight size={14} strokeWidth={2} />
                    </li>
                    <li className="min-w-0 truncate text-body font-semibold text-ink" aria-current="page">
                      {current.label}
                    </li>
                  </>
                )}
              </ol>
            </nav>

            {/* Global search: opens the command palette (also Ctrl+K anywhere).
                Full field from 1280px; below that (and beside the 280px sidebar
                on small laptops) it is the icon button in the action group.
                Only for the roles that may search patients (D-10). */}
            {search && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT))}
                className="group mx-auto hidden h-[38px] w-full min-w-0 max-w-[440px] items-center gap-[10px] rounded-control border border-line bg-surface-3 pl-[12px] pr-[6px] text-left text-body text-ink-3 shadow-[var(--shadow-card)] transition-colors duration-150 hover:border-line-2 hover:bg-white hover:text-ink-2 active:bg-surface-2 focus-visible:rounded-control focus-visible:outline-offset-2 xl:flex"
              >
                <Search size={16} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3 group-hover:text-ink-2" />
                <span className="min-w-0 flex-1 truncate">Search patients, UHID or phone</span>
                <kbd className="shrink-0 rounded-chip border border-line bg-white px-[6px] py-[2px] font-sans text-micro font-medium text-ink-3">Ctrl K</kbd>
              </button>
            )}

            <div className={cn("ml-auto flex shrink-0 items-center gap-[4px] sm:gap-[6px]", search && "xl:ml-0")}>
              {search && (
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT))}
                  aria-label="Search patients and screens"
                  className={cn(HEADER_ICON_BUTTON, "xl:hidden")}
                >
                  <Search size={18} strokeWidth={1.75} aria-hidden />
                </button>
              )}
              <NotificationsMenu />
              {/* Below 640px the Help button gives its room to the page title;
                  the same menu opens from "Help" in the account menu. */}
              <HelpMenu triggerClassName="max-sm:hidden" search={search} />
              {role === "admin" && canReset && (
                <span className="flex items-center pl-[2px] sm:pl-[4px]">
                  <ResetButton />
                </span>
              )}
              {/* A hairline sets the account apart from the utilities. */}
              <span aria-hidden className="mx-[4px] hidden h-[24px] w-px shrink-0 bg-line sm:block" />
              <RoleSwitcher users={users} current={user} demoMode={demoMode} />
            </div>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full min-w-0 max-w-[1680px] flex-1 min-[2400px]:max-w-[2000px] px-[16px] py-[20px] sm:px-[24px] sm:py-[28px] xl:px-[32px]"
        >
          {children}
        </main>
      </div>

      <Toaster flash={flash} />
      {search && <CommandPalette nav={nav} />}
      <PatientQuickView role={role} />
      <RememberPrintReturn />
    </div>
  );
}

function SidebarBody({
  demoMode,
  nav,
  role,
  roleLabel,
  hospital,
  mode,
  footer,
  headerAction,
}: {
  demoMode: boolean;
  nav: NavItem[];
  role: string;
  roleLabel: string;
  hospital: Hospital;
  mode: RailMode;
  footer?: React.ReactNode;
  headerAction?: React.ReactNode;
}) {
  const tip = useRailTooltip(mode);
  const hospitalId = useId();

  return (
    <>
      {/* Brand row, with the hospital this deployment serves (D-38: it replaces
          the Workspace card). 61px, so its hairline meets the header's. A div,
          never a <header>: the app header must stay the first <header>. */}
      <div className={cn("flex h-[61px] shrink-0 items-center gap-[12px] border-b border-rail-line/80", BRAND_ROW[mode])}>
        <Link
          href="/"
          aria-label="RF Health home"
          // The hospital describes the link in every mode: the visible name
          // (hidden below xl in "auto"), or a screen-reader-only copy when collapsed.
          aria-describedby={hospitalId}
          {...tip.props(`RF Health home, ${hospital.name}`)}
          className="flex min-w-0 items-center gap-[12px] rounded-control"
        >
          {/* The RF Health logo is dark green; the white tile keeps it legible
              on the navy rail without recolouring the mark. */}
          <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center overflow-hidden rounded-control bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/rf-health-mark.png" alt="" width={32} height={32} className="h-[32px] w-[32px]" />
          </span>
          {mode !== "collapsed" ? (
            <span className={BRAND_WORDS[mode]}>
              <span className="block text-[15px] font-semibold leading-[18px] tracking-[0.02em] text-white">RF HEALTH</span>
              <span id={hospitalId} className="block truncate text-caption text-rail-ink-2" title={hospital.name}>
                {hospital.name}
              </span>
            </span>
          ) : (
            <span id={hospitalId} className="sr-only">
              {hospital.name}
            </span>
          )}
        </Link>
        {headerAction && <span className="ml-auto">{headerAction}</span>}
        {tip.node}
      </div>

      {/* The menu scrolls when it is taller than the window, with a thin
          visible thumb (no hidden scrollbar). */}
      <div className="scrollbar-rail min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain py-[16px]">
        <SidebarNav items={nav} role={role} roleLabel={roleLabel} mode={mode} />
      </div>

      <div className={cn("shrink-0 border-t border-rail-line/80 py-[10px]", FOOTER[mode])}>
        {mode !== "collapsed" && (
          <div className={POWERED_FULL[mode]}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/rapdfly-logo.png" alt="" width={22} height={22} className="h-[22px] w-[22px] shrink-0 rounded-chip" />
            <p className="min-w-0">
              <span className="block text-label text-rail-ink-2">
                Powered by <span className="font-semibold tracking-[0.02em] text-rail-ink">RAPDFLY</span>
              </span>
              <span className="block text-caption text-rail-ink-2">{demoMode ? "Demo environment" : "Secure sign-in"}</span>
            </p>
          </div>
        )}
        {mode !== "expanded" && (
          <span
            title={`Powered by RAPDFLY · ${demoMode ? "Demo environment" : "Secure sign-in"}`}
            className={POWERED_LOGO[mode]}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/rapdfly-logo.png" alt="Powered by RAPDFLY" width={22} height={22} className="h-[22px] w-[22px] rounded-chip" />
          </span>
        )}
        {footer}
      </div>
    </>
  );
}

/**
 * Collapse and Expand. Wide rail: "Collapse" with its icon at the right.
 * Icon rail: an icon-only Expand with a tooltip. In auto mode both are in the
 * DOM and CSS shows the one that fits the width (display: none takes the other
 * out of the accessibility tree). A choice sets the mode and is remembered.
 */
function RailToggle({ mode, onChoose }: { mode: RailMode; onChoose: (next: "expanded" | "collapsed") => void }) {
  const tip = useRailTooltip(mode);
  const firstRef = useRef<HTMLButtonElement>(null);
  const keepFocus = useRef(false);

  // The first button is always the one shown after a choice (Collapse when
  // expanded, Expand when collapsed) and React keeps its DOM node, so focus
  // stays. Only Collapse in auto mode is removed under the user's focus: hand
  // focus to the Expand button that replaced it.
  useEffect(() => {
    if (!keepFocus.current) return;
    keepFocus.current = false;
    if (firstRef.current && document.activeElement !== firstRef.current) firstRef.current.focus();
  }, [mode]);

  const choose = (next: "expanded" | "collapsed") => (e: React.MouseEvent<HTMLButtonElement>) => {
    keepFocus.current = document.activeElement === e.currentTarget;
    onChoose(next);
  };

  const expand = (
    <PanelLeftOpen size={18} strokeWidth={1.75} aria-hidden />
  );
  const collapse = (
    <>
      <span>Collapse</span>
      <PanelLeftClose size={18} strokeWidth={1.75} aria-hidden />
    </>
  );

  return (
    <>
      {mode === "expanded" ? (
        <button
          ref={firstRef}
          type="button"
          onClick={choose("collapsed")}
          aria-label="Collapse sidebar"
          aria-expanded={true}
          aria-controls="app-sidebar"
          className={cn("flex h-[36px] w-full items-center justify-between rounded-control px-[12px] text-label", RAIL_BUTTON_STATES)}
        >
          {collapse}
        </button>
      ) : (
        <button
          ref={firstRef}
          type="button"
          onClick={choose("expanded")}
          aria-label="Expand sidebar"
          aria-expanded={false}
          aria-controls="app-sidebar"
          {...tip.props("Expand sidebar")}
          className={cn(
            "flex h-[40px] w-[44px] items-center justify-center rounded-control",
            RAIL_BUTTON_STATES,
            mode === "auto" && "xl:hidden"
          )}
        >
          {expand}
        </button>
      )}
      {mode === "auto" && (
        <button
          type="button"
          onClick={choose("collapsed")}
          aria-label="Collapse sidebar"
          aria-expanded={true}
          aria-controls="app-sidebar"
          className={cn("hidden h-[36px] w-full items-center justify-between rounded-control px-[12px] text-label xl:flex", RAIL_BUTTON_STATES)}
        >
          {collapse}
        </button>
      )}
      {tip.node}
    </>
  );
}
