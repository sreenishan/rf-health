import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, appUser } from "@/lib/db";
import { getCurrentUser, NAV_BY_ROLE } from "@/lib/auth";
import { HOSPITAL, ROLE_LABEL } from "@/lib/constants";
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

  const users = await db
    .select({ id: appUser.id, name: appUser.name, role: appUser.role })
    .from(appUser);
  const nav = NAV_BY_ROLE[user.role] ?? [];
  // Every section in the product, so the breadcrumb can name a screen even when
  // it is not in this role's own menu (auth is cosmetic; any screen is reachable).
  const allNav = [...new Map(Object.values(NAV_BY_ROLE).flat().map((i) => [i.href, i])).values()];

  // Read on the server so a collapsed sidebar renders collapsed on first paint.
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === "1";
  const flash = await readFlash();

  return (
    <ShellFrame
      nav={nav}
      allNav={allNav}
      role={user.role}
      roleLabel={ROLE_LABEL[user.role] ?? user.role}
      user={{ id: user.id, name: user.name, role: user.role }}
      users={users}
      hospital={{ name: HOSPITAL.name, tagline: HOSPITAL.tagline, logoUrl: HOSPITAL.logoUrl }}
      initialCollapsed={collapsed}
      flash={flash}
    >
      {children}
    </ShellFrame>
  );
}
