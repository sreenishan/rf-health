"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, PanelLeftClose, PanelLeftOpen, Search, X } from "lucide-react";
import { SidebarNav, type NavItem, activeItem } from "@/components/sidebar-nav";
import { RoleSwitcher } from "@/components/role-switcher";
import { ResetButton } from "@/components/reset-button";
import { cn } from "@/lib/utils";
import { SIDEBAR_COOKIE } from "@/lib/shell";
import { Toaster } from "@/components/toaster";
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
      {/* ── Desktop sidebar ──────────────────────────────────────────────── */}
      <aside
        data-app-sidebar
        aria-label="Primary"
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden flex-col bg-rail text-rail-ink transition-[width] duration-200 ease-out lg:flex",
          collapsed ? "w-[72px]" : "w-[252px]"
        )}
      >
        <SidebarBody
          demoMode={demoMode}
          nav={nav}
          role={role}
          roleLabel={roleLabel}
          hospital={hospital}
          collapsed={collapsed}
          footer={
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              className={cn(
                "flex h-[36px] items-center gap-[10px] rounded-[8px] px-[10px] text-[12.5px] text-rail-ink-2 hover:bg-rail-2 hover:text-white",
                collapsed ? "w-[40px] justify-center px-0" : "w-full"
              )}
            >
              {collapsed ? (
                <PanelLeftOpen size={17} strokeWidth={1.75} />
              ) : (
                <>
                  <PanelLeftClose size={17} strokeWidth={1.75} />
                  Collapse
                </>
              )}
            </button>
          }
        />
      </aside>

      {/* ── Mobile / tablet drawer (rendered only while open) ────────────── */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 bg-[rgb(11_33_48/0.45)]"
          />
          <aside
            data-app-sidebar
            className="absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col bg-rail text-rail-ink shadow-[var(--shadow-pop)]"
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
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation"
                  className="flex h-[36px] w-[36px] items-center justify-center rounded-[8px] text-rail-ink-2 hover:bg-rail-2 hover:text-white"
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
          collapsed ? "lg:pl-[72px]" : "lg:pl-[252px]"
        )}
      >
        <header
          data-app-header
          className="sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur-[6px]"
        >
          <div className="mx-auto flex h-[60px] w-full max-w-[1680px] items-center gap-[12px] min-[2400px]:max-w-[2000px] px-[16px] sm:px-[24px] xl:px-[32px]">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation"
              className="-ml-[6px] flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-[8px] text-ink-2 hover:bg-surface-2 hover:text-ink lg:hidden"
            >
              <Menu size={20} strokeWidth={1.75} />
            </button>

            {/* Where am I: role, then section. The page title itself lives in
                the page header below, so it is never said twice at the same size. */}
            <nav aria-label="Breadcrumb" className="min-w-0 flex-1 lg:flex-none">
              <ol className="flex min-w-0 items-center gap-[6px] text-[13px]">
                <li className="hidden shrink-0 text-ink-3 sm:block">{roleLabel}</li>
                {current && (
                  <>
                    <li aria-hidden className="hidden text-line-2 sm:block">
                      /
                    </li>
                    <li className="truncate font-semibold text-ink" aria-current="page">
                      {current.label}
                    </li>
                  </>
                )}
              </ol>
            </nav>

            {/* Global patient search: posts to the register's own ?q= filter. */}
            <form
              action="/patients"
              method="get"
              role="search"
              className="mx-auto hidden w-full max-w-[420px] lg:block"
            >
              <label className="relative block">
                <span className="sr-only">Search patients by name, UHID or phone</span>
                <Search
                  size={16}
                  strokeWidth={2}
                  aria-hidden
                  className="pointer-events-none absolute left-[12px] top-1/2 -translate-y-1/2 text-ink-3"
                />
                <input
                  type="search"
                  name="q"
                  autoComplete="off"
                  placeholder="Search patients, UHID or phone"
                  className="h-[38px] w-full rounded-[8px] border border-line bg-surface-3 pl-[38px] pr-[12px] text-[13px] text-ink placeholder:text-ink-3 hover:border-line-2 focus:border-accent focus:bg-white focus:outline-none focus:ring-[3px] focus:ring-accent/15"
                />
              </label>
            </form>

            <div className="ml-auto flex shrink-0 items-center gap-[8px] lg:ml-0">
              <Link
                href="/patients"
                aria-label="Search patients"
                className="flex h-[40px] w-[40px] items-center justify-center rounded-[8px] text-ink-2 hover:bg-surface-2 hover:text-ink lg:hidden"
              >
                <Search size={18} strokeWidth={1.75} />
              </Link>
              {role === "admin" && canReset && <ResetButton />}
              <RoleSwitcher users={users} current={user} demoMode={demoMode} />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-[1680px] flex-1 min-[2400px]:max-w-[2000px] px-[16px] py-[20px] sm:px-[24px] sm:py-[28px] xl:px-[32px]">
          {children}
        </main>
      </div>

      <Toaster flash={flash} />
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
          "flex h-[60px] shrink-0 items-center gap-[10px] border-b border-rail-line",
          collapsed ? "justify-center px-0" : "px-[18px]"
        )}
      >
        <Link
          href="/"
          aria-label="RF Health home"
          className="flex min-w-0 items-center gap-[10px] rounded-[8px]"
        >
          {/* The RF Health logo is dark green; the white tile keeps it legible
              on the navy rail without recolouring the mark. */}
          <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/rf-health-mark.png" alt="" width={32} height={32} className="h-[32px] w-[32px]" />
          </span>
          {!collapsed && (
            <span className="min-w-0 leading-none">
              <span className="block text-[14px] font-bold tracking-[0.05em] text-white">
                RF HEALTH
              </span>
              <span className="mt-[4px] block text-[10.5px] font-medium tracking-[0.04em] text-rail-ink-2">
                Healthcare Platform
              </span>
            </span>
          )}
        </Link>
        {headerAction && <span className="ml-auto">{headerAction}</span>}
      </div>

      {/* Hospital workspace */}
      {collapsed ? (
        <div className="flex justify-center border-b border-rail-line py-[14px]" title={hospital.name}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={hospital.logoUrl} alt={hospital.name} width={28} height={28} className="h-[28px] w-[28px] object-contain" />
        </div>
      ) : (
        <div className="border-b border-rail-line px-[14px] py-[14px]">
          <div className="flex items-center gap-[10px] rounded-[10px] bg-rail-2/70 px-[10px] py-[10px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={hospital.logoUrl} alt="" width={28} height={28} className="h-[28px] w-[28px] shrink-0 object-contain" />
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold leading-[17px] text-white">
                {hospital.name}
              </span>
              <span className="block truncate text-[11.5px] leading-[15px] text-rail-ink-2">
                {hospital.tagline}
              </span>
            </span>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-[16px]">
        <SidebarNav items={nav} role={role} roleLabel={roleLabel} collapsed={collapsed} />
      </div>

      <div
        className={cn(
          "shrink-0 border-t border-rail-line py-[12px]",
          collapsed ? "flex flex-col items-center gap-[8px] px-0" : "px-[14px]"
        )}
      >
        {!collapsed && (
          <div className="mb-[10px] flex items-center gap-[10px] px-[10px] text-[11px] leading-[16px] text-rail-ink-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/rapdfly-logo.png" alt="" width={24} height={24} className="h-[24px] w-[24px] shrink-0 rounded-[4px]" />
            <p>
              Powered by <span className="font-semibold text-rail-ink">RAPDFLY</span>
              <span className="block">{demoMode ? "Demo environment" : "Secure sign-in"}</span>
            </p>
          </div>
        )}
        {footer}
      </div>
    </>
  );
}
