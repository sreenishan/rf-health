import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, appUser } from "@/lib/db";
import { isPublicDemo, manualResetAllowed } from "@/lib/deployment";
import { canAccess, getSignedIn, landingFor, NAV_BY_ROLE } from "@/lib/auth";
import { MODULE_NAV, SELF_SERVICE_NAV, navFor } from "@/lib/access";
import { modulesOf } from "@/lib/modules";
import { NoAccess } from "@/components/no-access";
import { ROLE_LABEL } from "@/lib/role-labels";
import { getHospitalBrand } from "@/lib/hospital";
import { ShellFrame } from "@/components/shell-frame";
import { SIDEBAR_COOKIE } from "@/lib/shell";
import { readFlash } from "@/lib/flash";
import { recordPageRefused } from "@/lib/security-log";

/**
 * The RF Health application shell: navy sidebar, slim header, and a centred
 * content column capped for large screens. Server side it only resolves who is
 * signed in and what they can navigate to; layout state lives in ShellFrame.
 */
export async function AppShell({ children }: { children: React.ReactNode }) {
  const signedIn = await getSignedIn();
  if (!signedIn) redirect("/login");
  const user = signedIn.user;
  const pathname = (await headers()).get("x-pathname") ?? "/";
  // A password someone else chose is replaced first: My Account is the only
  // screen, and the menu offers nothing else until then (HMIS-018, 150).
  if (signedIn.passwordChangeRequired && pathname !== "/account") redirect("/account");

  // The administration modules this login holds (step 5): the administrator
  // every one; anyone else those an active grant gives them. Their screens
  // join the menu (navFor) and open (canAccess below).
  const modules = signedIn.passwordChangeRequired ? [] : await modulesOf(user);
  const nav = signedIn.passwordChangeRequired ? [] : navFor(user.role, modules);
  // Every section in the product, so the breadcrumb can name a screen even when
  // it is not in this role's own menu.
  const allNav = [
    ...new Map([...Object.values(NAV_BY_ROLE), ...Object.values(MODULE_NAV), SELF_SERVICE_NAV].flat().map((i) => [i.href, i])).values(),
  ];

  // Read on the server so the rail renders in the saved mode on first paint:
  // "1" collapsed, "0" expanded, null (no saved choice) follows the window (D-38).
  const pref = (await cookies()).get(SIDEBAR_COOKIE)?.value;
  const collapsed = pref === "1" ? true : pref === "0" ? false : null;
  const flash = await readFlash();
  // Name and logo from Masters > Hospital profile, plus demo mode, in one read
  // of the profile row (memoised, so the dashboard reuses it).
  const brand = await getHospitalBrand();
  const demoMode = brand.demoMode;

  // The role switcher's one-click targets, the administrator included. Only
  // sent to the browser in demo mode (otherwise it would hand every client the
  // staff directory). Disabled accounts are left out (loginAs refuses them anyway).
  const users = demoMode
    ? await db
        .select({ id: appUser.id, name: appUser.name, role: appUser.role })
        .from(appUser)
        .where(eq(appUser.active, true))
        .orderBy(asc(appUser.id))
    : [];

  // Page access: the role's own menu (plus a patient's record); the
  // administrator opens everything. What actually withholds a page's data is
  // requirePageAccess() at the top of each page; this is the second layer.
  // Either one refusing a signed-in user is a security event (GAP-090),
  // written once for the two.
  const allowed = canAccess(user.role, pathname, modules);
  if (!allowed) await recordPageRefused(user.id, user.name, user.role, pathname);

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
      canReset={manualResetAllowed()}
      publicDemo={isPublicDemo()}
    >
      {allowed ? children : <NoAccess roleLabel={ROLE_LABEL[user.role] ?? user.role} home={landingFor(user.role)} />}
    </ShellFrame>
  );
}
