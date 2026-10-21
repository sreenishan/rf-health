"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, ChevronRight, ChevronsUpDown, Menu, PanelLeftClose, PanelLeftOpen, Search, X } from "lucide-react";
import { SidebarNav, type NavItem, activeItem, useRailTooltip } from "@/components/sidebar-nav";
import { RoleSwitcher } from "@/components/role-switcher";
import { ResetButton } from "@/components/reset-button";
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

/**
 * Client half of the shell: sidebar collapse (desktop, remembered in a
 * cookie), the mobile navigation drawer, and the header. Everything below
 * 1024px navigates through the drawer.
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
  children,
}: {
  nav: NavItem[];
  allNav: NavItem[];
  role: string;
  roleLabel: string;
  user: U;
  users: U[];
  hospital: { name: string; tagline: string; logoUrl: string };
  initialCollapsed: boolean;
  flash: Flash | null;
  demoMode: boolean;
  /** False on the live site: Reset Demo would wipe production. */
  canReset: boolean;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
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

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  };

  const current = activeItem(nav, pathname) ?? activeItem(allNav, pathname);

  return (
    <div className="min-h-dvh bg-surface-2">
      {/* Keyboard users skip the sidebar and header straight to the page. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-1/2 focus:top-[64px] focus:-translate-x-1/2 focus:z-[70] focus:rounded-[8px] focus:border focus:border-line focus:bg-white focus:px-[14px] focus:py-[10px] focus:text-[13px] focus:font-semibold focus:text-accent focus:shadow-[var(--shadow-pop)]"
      >
        Skip to content
      </a>

      {/* ── Desktop sidebar ──────────────────────────────────────────────── */}
      <aside
        data-app-sidebar
        aria-label="Primary"
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden flex-col bg-rail text-rail-ink transition-[width] duration-200 ease-out lg:flex",
          collapsed ? "w-[76px]" : "w-[280px]"
        )}
      >
        <SidebarBody
          demoMode={demoMode}
          nav={nav}
          role={role}
          roleLabel={roleLabel}
          hospital={hospital}
          collapsed={collapsed}
          footer={<CollapseButton collapsed={collapsed} onClick={toggleCollapsed} />}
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
            className="drawer-in absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col bg-rail text-rail-ink shadow-[0_8px_32px_rgb(0_0_0/0.28)]"
          >
            <SidebarBody
              demoMode={demoMode}
              nav={nav}
              role={role}
              roleLabel={roleLabel}
              hospital={hospital}
              collapsed={false}
              headerAction={
                <button
                  ref={drawerCloseRef}
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation"
                  className="flex h-[40px] w-[40px] items-center justify-center rounded-[8px] text-rail-ink-2 transition-colors duration-150 hover:bg-white/[0.06] hover:text-white"
                >
                  <X size={18} strokeWidth={1.75} />
                </button>
              }
            />
          </aside>
        </div>
      )}

      {/* ── Header + content ─────────────────────────────────────────────── */}
      <div
        className={cn(
          "flex min-h-dvh min-w-0 flex-col transition-[padding] duration-200 ease-out",
          collapsed ? "lg:pl-[76px]" : "lg:pl-[280px]"
        )}
      >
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
  collapsed,
  footer,
  headerAction,
}: {
  demoMode: boolean;
  nav: NavItem[];
  role: string;
  roleLabel: string;
  hospital: { name: string; tagline: string; logoUrl: string };
  collapsed: boolean;
  footer?: React.ReactNode;
  headerAction?: React.ReactNode;
}) {
  return (
    <>
      {/* Platform brand */}
      <div
        className={cn(
          "flex h-[68px] shrink-0 items-center gap-[12px] border-b border-rail-line/80",
          collapsed ? "justify-center px-0" : "px-[20px]"
        )}
      >
        <Link href="/" aria-label="RF Health home" className="flex min-w-0 items-center gap-[12px] rounded-[8px]">
          {/* The RF Health logo is dark green; the white tile keeps it legible
              on the navy rail without recolouring the mark. */}
          <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/rf-health-mark.png" alt="" width={34} height={34} className="h-[34px] w-[34px]" />
          </span>
          {!collapsed && (
            <span className="min-w-0">
              <span className="block text-[17px] font-semibold leading-[20px] tracking-[0.02em] text-white">RF HEALTH</span>
              <span className="block text-[12px] leading-[16px] text-rail-ink-2">Healthcare Platform</span>
            </span>
          )}
        </Link>
        {headerAction && <span className="ml-auto">{headerAction}</span>}
      </div>

      <Workspace hospital={hospital} collapsed={collapsed} demoMode={demoMode} />

      <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain py-[18px]">
        <SidebarNav items={nav} role={role} roleLabel={roleLabel} collapsed={collapsed} />
      </div>

      <div className={cn("shrink-0 border-t border-rail-line/80 py-[12px]", collapsed ? "flex flex-col items-center gap-[6px]" : "px-[16px]")}>
        {collapsed ? (
          <span
            title={`Powered by RAPDFLY · ${demoMode ? "Demo environment" : "Secure sign-in"}`}
            className="flex h-[40px] w-[40px] items-center justify-center"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/rapdfly-logo.png" alt="Powered by RAPDFLY" width={22} height={22} className="h-[22px] w-[22px] rounded-[4px]" />
          </span>
        ) : (
          <div className="mb-[6px] flex items-center gap-[10px] px-[12px] py-[6px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/rapdfly-logo.png" alt="" width={22} height={22} className="h-[22px] w-[22px] shrink-0 rounded-[4px]" />
            <p className="min-w-0 leading-[16px]">
              <span className="block text-[12.5px] text-rail-ink-2">
                Powered by <span className="font-semibold tracking-[0.02em] text-rail-ink">RAPDFLY</span>
              </span>
              <span className="block text-[11.5px] text-rail-ink-2/75">{demoMode ? "Demo environment" : "Secure sign-in"}</span>
            </p>
          </div>
        )}
        {footer}
      </div>
    </>
  );
}

/**
 * The hospital this session works in, styled as a workspace selector. RF
 * Health runs one hospital per deployment, so the menu confirms the current
 * workspace rather than offering a switch.
 */
function Workspace({
  hospital,
  collapsed,
  demoMode,
}: {
  hospital: { name: string; tagline: string; logoUrl: string };
  collapsed: boolean;
  demoMode: boolean;
}) {
  const [open, setOpen] = useState(false);
  const tip = useRailTooltip(collapsed && !open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div
      className={cn(
        "relative shrink-0 border-b border-rail-line/80",
        collapsed ? "flex justify-center py-[14px]" : "px-[16px] py-[16px]"
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={collapsed ? `Workspace: ${hospital.name}` : undefined}
        {...tip.props(hospital.name)}
        className={cn(
          "flex items-center rounded-[10px] border border-rail-line bg-rail-2/60 text-left transition-colors duration-150 hover:border-rail-hover hover:bg-rail-2",
          collapsed ? "h-[44px] w-[44px] justify-center" : "w-full gap-[12px] px-[12px] py-[11px]"
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={hospital.logoUrl} alt="" width={32} height={32} className="h-[32px] w-[32px] shrink-0 rounded-[6px] object-contain" />
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold leading-[19px] text-white">{hospital.name}</span>
              <span className="block text-[12px] leading-[16px] text-rail-ink-2">{hospital.tagline}</span>
            </span>
            <ChevronsUpDown size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-rail-ink-2" />
          </>
        )}
      </button>
      {tip.node}

      {open && (
        <>
          <button
            type="button"
            aria-label="Close workspace menu"
            tabIndex={-1}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            role="dialog"
            aria-label="Workspace"
            className={cn(
              "absolute z-50 rounded-[10px] border border-rail-line bg-rail-pop p-[6px] shadow-[0_12px_32px_rgb(0_0_0/0.3)]",
              collapsed ? "left-[64px] top-[10px] w-[248px]" : "left-[16px] right-[16px] top-[calc(100%-8px)]"
            )}
          >
            <p className="px-[10px] pb-[6px] pt-[6px] text-[11px] font-medium uppercase tracking-[0.09em] text-rail-ink-2">
              Workspace
            </p>
            <div className="flex items-center gap-[10px] rounded-[8px] bg-white/[0.05] px-[10px] py-[9px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={hospital.logoUrl} alt="" width={24} height={24} className="h-[24px] w-[24px] rounded-[5px]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium text-white">{hospital.name}</span>
                <span className="block truncate text-[11.5px] text-rail-ink-2">
                  {demoMode ? "Demo environment" : hospital.tagline}
                </span>
              </span>
              <Check size={15} strokeWidth={2} aria-label="Current workspace" className="shrink-0 text-rail-accent" />
            </div>
            <p className="px-[10px] pb-[6px] pt-[8px] text-[11.5px] leading-[16px] text-rail-ink-2">
              This deployment serves one hospital.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

/** Expanded: "Collapse" with its icon at the right. Collapsed: an icon-only expand control. */
function CollapseButton({ collapsed, onClick }: { collapsed: boolean; onClick: () => void }) {
  const tip = useRailTooltip(collapsed);
  return (
    <>
      <button
        type="button"
        onClick={onClick}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!collapsed}
        {...tip.props("Expand sidebar")}
        className={cn(
          "flex h-[40px] items-center rounded-[8px] text-[13px] text-rail-ink-2 transition-colors duration-150 hover:bg-white/[0.045] hover:text-white",
          collapsed ? "w-[44px] justify-center" : "w-full justify-between px-[12px]"
        )}
      >
        {collapsed ? (
          <PanelLeftOpen size={18} strokeWidth={1.75} aria-hidden />
        ) : (
          <>
            <span>Collapse</span>
            <PanelLeftClose size={18} strokeWidth={1.75} aria-hidden />
          </>
        )}
      </button>
      {tip.node}
    </>
  );
}
