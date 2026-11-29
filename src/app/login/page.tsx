import { cookies } from "next/headers";
import { asc, eq } from "drizzle-orm";
import { db, appUser, consultant, department, staff } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { isPublicDemo, manualResetAllowed } from "@/lib/deployment";
import { PUBLIC_DEMO_BANNER_TEXT, PublicDemoBanner } from "@/components/public-demo-banner";
import { ROLE_LABEL } from "@/lib/role-labels";
import { isDemoMode, landingFor } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { Toaster } from "@/components/toaster";
import { BrandMark, LoginCard } from "./_picker/login-card";
import type { RoleGroup } from "./_picker/role-chips";
import { ROLE_ORDER, ROLE_SCOPE } from "./_picker/roles";
import { BrandVisual } from "./_picker/brand-visual";
import "./login.css";

export const dynamic = "force-dynamic";

/**
 * Sign-in. Two halves from lg up: the RF Health brand panel on the left (about
 * 55%: the product, headline, highlights and an illustrated hospital, drawn in
 * code, with a curved edge into the light side) and the sign-in card centred
 * on the right. Below lg the brand panel becomes a compact navy header and the
 * card leads, full width.
 *
 * Staff sign in with a username and password (the `signIn` action). In demo
 * mode the card also offers quick sign-in: a chip per role, each opening a
 * list of that role's demo logins, which post `loginAs`; the server refuses
 * those when demo mode is off, and the page then shows only the password form.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await ensureSeeded();
  const { error } = await searchParams;
  // The username of a refused sign-in comes back from a short-lived cookie set
  // by signIn, never from the URL (HMIS-150).
  const lastUsername = (await cookies()).get("hms_last_username")?.value;
  const demoMode = await isDemoMode();
  const flash = await readFlash();
  const publicDemo = isPublicDemo();

  // The demo logins, only in demo mode (otherwise the page would hand every
  // visitor the staff directory). Disabled accounts are left out (loginAs
  // refuses them anyway); oldest first, so each role's original login leads.
  const users = demoMode
    ? await db
        .select({ id: appUser.id, name: appUser.name, role: appUser.role, department: consultant.department, staffDepartment: department.name })
        .from(appUser)
        .leftJoin(consultant, eq(consultant.id, appUser.consultantId))
        // A staff login's department (owner decision, 30 Nov 2026: one staff
        // login per non-clinical department), shown under its name as a
        // doctor's specialty is.
        .leftJoin(staff, eq(staff.userId, appUser.id))
        .leftJoin(department, eq(department.id, staff.departmentId))
        .where(eq(appUser.active, true))
        .orderBy(asc(appUser.id))
    : [];

  // Every role gets a chip, the administrator included (owner decision, 14 Oct
  // 2026). Where Reset Demo is switched off (the default, and always on
  // production), the administrator's scope does not promise it. On the public
  // demo (HMS_PUBLIC_DEMO=1) it says what stays locked there.
  const adminScope = publicDemo
    ? "Every screen (clinical records read-only) and the masters; users and sign-in are view-only here"
    : manualResetAllowed()
      ? ROLE_SCOPE.admin
      : "Every screen (clinical records read-only), the masters and user accounts";
  const groups: RoleGroup[] = ROLE_ORDER.map((role) => ({
    role,
    roleLabel: ROLE_LABEL[role] ?? role,
    scope: role === "admin" ? adminScope : ROLE_SCOPE[role],
    users: users
      .filter((u) => u.role === role)
      .map((u) => ({
        id: u.id,
        name: u.name,
        detail: role === "doctor" && u.department ? u.department : role === "staff" && u.staffDepartment ? u.staffDepartment : null,
        landing: landingFor(u.role),
      })),
  })).filter((g) => g.users.length > 0);

  return (
    <div className="login-viewport min-h-dvh bg-login-canvas font-[family-name:var(--font-brand)] text-login-ink lg:grid lg:grid-cols-[round(down,46%,1px)_minmax(0,1fr)] xl:grid-cols-[round(down,52%,1px)_minmax(0,1fr)] min-[1440px]:grid-cols-[round(down,55%,1px)_minmax(0,1fr)] lg:overflow-hidden">
      {/* Below lg the page scrolls as a document: the public demo's banner is a
          full-width strip at the very top. From lg it is a status pill above the card. */}
      {publicDemo && <PublicDemoBanner className="lg:hidden" />}

      {/* Phones and tablets: the brand panel collapses to a compact navy header. */}
      <header className="login-hero relative flex items-center gap-[12px] overflow-hidden px-[16px] pb-[18px] pt-[max(16px,env(safe-area-inset-top))] text-white sm:px-[32px] lg:hidden">
        <div aria-hidden className="login-hero-light" />
        <BrandMark size={40} />
        <div className="relative min-w-0 leading-none">
          <p className="text-[18px] font-bold tracking-[0.04em]">RF HEALTH</p>
          <p className="mt-[5px] text-[12px] font-medium tracking-[0.08em] text-login-hero-ink-2">by RAPDFLY</p>
        </div>
      </header>

      <BrandVisual />

      <main className="login-canvas relative flex min-h-0 flex-col items-center px-[12px] pt-[16px] pb-[max(24px,env(safe-area-inset-bottom))] sm:px-[32px] sm:py-[40px] lg:h-full lg:overflow-y-auto lg:px-[clamp(24px,3vw,64px)] h-760:py-[16px]">
        {publicDemo && (
          <p
            role="note"
            aria-label="Demo environment"
            data-public-demo-banner
            className="login-rise mb-[20px] hidden shrink-0 items-center gap-[10px] self-end rounded-full border border-login-line bg-white/80 px-[16px] py-[8px] text-[13px] font-medium text-login-navy shadow-[0_6px_20px_-12px_rgb(20_60_120/0.35)] backdrop-blur lg:flex"
          >
            <span aria-hidden className="login-pulse h-[9px] w-[9px] rounded-full bg-login-ok" />
            {PUBLIC_DEMO_BANNER_TEXT}
          </p>
        )}
        <div className="flex w-full flex-1 items-start justify-center lg:items-center">
          <div className="login-rise login-rise-delay flex w-full justify-center">
            <LoginCard demoMode={demoMode} groups={groups} error={error} lastUsername={lastUsername} />
          </div>
        </div>
        <p className="mt-[20px] flex shrink-0 items-center gap-[8px] text-[12px] text-login-ink-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/rapdfly-logo.png" alt="" width={16} height={16} className="h-[16px] w-[16px] rounded-[3px]" />
          <span>
            RF Health by <span className="font-semibold tracking-[0.02em] text-login-navy">RAPDFLY</span>
          </span>
        </p>
      </main>
      <Toaster flash={flash} />
    </div>
  );
}
