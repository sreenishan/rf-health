import { cookies, headers } from "next/headers";
import Link from "next/link";
import { ShieldX } from "lucide-react";
import { redirect } from "next/navigation";
import { db, appUser } from "@/lib/db";
import { resetAllowed } from "@/lib/db/bootstrap";
import { canAccess, getCurrentUser, isDemoMode, landingFor, NAV_BY_ROLE } from "@/lib/auth";
import { buttonVariants } from "@/components/ui/button";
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
  const demoMode = await isDemoMode();

  // Page access: the role's own menu (plus a patient's record); the
  // administrator opens everything. A blocked page is not rendered at all.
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
      hospital={{ name: HOSPITAL.name, tagline: HOSPITAL.tagline, logoUrl: HOSPITAL.logoUrl }}
      initialCollapsed={collapsed}
      flash={flash}
      demoMode={demoMode}
      canReset={resetAllowed()}
    >
      {allowed ? children : <NoAccess roleLabel={ROLE_LABEL[user.role] ?? user.role} home={landingFor(user.role)} />}
    </ShellFrame>
  );
}

function NoAccess({ roleLabel, home }: { roleLabel: string; home: string }) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <div className="w-full max-w-[460px] rounded-[12px] border border-line bg-white px-[28px] py-[32px] text-center shadow-[var(--shadow-card)]">
        <div className="mx-auto mb-[16px] flex h-[48px] w-[48px] items-center justify-center rounded-[12px] border border-warn-border bg-warn-soft text-warn">
          <ShieldX size={22} strokeWidth={1.75} />
        </div>
        <h1 className="text-[16px] font-semibold text-ink">No access to this screen</h1>
        <p className="mt-[6px] text-[13px] leading-[20px] text-ink-3">
          The {roleLabel} role cannot open this page. Ask an administrator if you need it.
        </p>
        <div className="mt-[20px]">
          <Link href={home} className={buttonVariants()}>
            Go to my workspace
          </Link>
        </div>
      </div>
    </div>
  );
}
