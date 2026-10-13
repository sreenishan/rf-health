import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, appUser } from "@/lib/db";
import { resetAllowed } from "@/lib/db/bootstrap";
import { canAccess, getCurrentUser, landingFor, NAV_BY_ROLE, oneClickAllowed } from "@/lib/auth";
import { NoAccess } from "@/components/no-access";
import { ROLE_LABEL } from "@/lib/constants";
import { getHospitalBrand } from "@/lib/hospital";
import { ShellFrame } from "@/components/shell-frame";
import { SIDEBAR_COOKIE } from "@/lib/shell";
import { readFlash } from "@/lib/flash";

/**
 * The RF Health application shell: navy sidebar, slim header, and a centred
 * content column capped for large screens. Server side it only resolves who is
 * signed in and what they can navigate to; layout state lives in ShellFrame.
 */
export async function AppShell({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const nav = NAV_BY_ROLE[user.role] ?? [];
  // Every section in the product, so the breadcrumb can name a screen even when
  // it is not in this role's own menu.
  const allNav = [...new Map(Object.values(NAV_BY_ROLE).flat().map((i) => [i.href, i])).values()];

  // Read on the server so a collapsed sidebar renders collapsed on first paint.
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === "1";
  const flash = await readFlash();
  // Name and logo from Masters > Hospital profile, plus demo mode, in one read
  // of the profile row (memoised, so the dashboard reuses it).
  const brand = await getHospitalBrand();
  const demoMode = brand.demoMode;

  // The role switcher's one-click targets. Only sent to the browser in demo
  // mode (otherwise it would hand every client the staff directory), and never
  // the administrator on the live site, where that account needs its password.
  // Disabled accounts are left out (loginAs refuses them anyway).
  const users = demoMode
    ? (
        await db
          .select({ id: appUser.id, name: appUser.name, role: appUser.role })
          .from(appUser)
          .where(eq(appUser.active, true))
      ).filter((u) => oneClickAllowed(u.role))
    : [];

  // Page access: the role's own menu (plus a patient's record); the
  // administrator opens everything. What actually withholds a page's data is
  // requirePageAccess() at the top of each page; this is the second layer.
  const pathname = (await headers()).get("x-pathname") ?? "/";
  const allowed = canAccess(user.role, pathname);

  return (
    <ShellFrame
      nav={nav}
      allNav={allNav}
      role={user.role}
      roleLabel={ROLE_LABEL[user.role] ?? user.role}
      user={{ id: user.id, name: user.name, role: user.role }}
      users={users}
      hospital={{ name: brand.name, tagline: brand.tagline, logoUrl: brand.logoUrl }}
      initialCollapsed={collapsed}
      flash={flash}
      demoMode={demoMode}
      canReset={resetAllowed()}
    >
      {allowed ? children : <NoAccess roleLabel={ROLE_LABEL[user.role] ?? user.role} home={landingFor(user.role)} />}
    </ShellFrame>
  );
}
