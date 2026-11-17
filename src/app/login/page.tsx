import { cookies } from "next/headers";
import { asc, eq } from "drizzle-orm";
import { db, appUser, consultant } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { isPublicDemo, manualResetAllowed } from "@/lib/deployment";
import { PublicDemoBanner } from "@/components/public-demo-banner";
import { HOSPITAL } from "@/lib/constants";
import { ROLE_LABEL } from "@/lib/role-labels";
import { isDemoMode, landingFor } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { Toaster } from "@/components/toaster";
import { BrandMark, LoginCard } from "./_picker/login-card";
import type { RoleGroup } from "./_picker/role-chips";
import { ROLE_ORDER, ROLE_SCOPE } from "./_picker/roles";
import { BrandVisual } from "./_picker/brand-visual";

export const dynamic = "force-dynamic";

/**
 * Sign-in. Two halves from lg up: an RF Health visual panel on the left (the
 * product, its tagline and the hospital this workspace belongs to, drawn in
 * code), and the sign-in card on the right. Below lg the visual becomes a slim
 * navy band above the card.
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
        .select({ id: appUser.id, name: appUser.name, role: appUser.role, department: consultant.department })
        .from(appUser)
        .leftJoin(consultant, eq(consultant.id, appUser.consultantId))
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
        detail: role === "doctor" && u.department ? u.department : null,
        landing: landingFor(u.role),
      })),
  })).filter((g) => g.users.length > 0);

  return (
    <div className="login-viewport min-h-dvh bg-brand-canvas font-[family-name:var(--font-brand)] text-brand-ink lg:grid lg:grid-cols-2 lg:overflow-hidden">
      {/* Below lg the page scrolls as a document: the public demo's banner is a
          full-width strip at the very top. From lg it is a pill above the card. */}
      {publicDemo && <PublicDemoBanner className="lg:hidden" />}

      {/* Phones and tablets: the visual collapses to a slim navy band. */}
      <header className="login-brand-panel relative flex items-center gap-[12px] overflow-hidden px-[16px] py-[14px] text-brand-navy-ink sm:px-[32px] lg:hidden">
        <BrandMark size={32} />
        <div className="min-w-0 leading-none">
          <p className="text-[15px] font-bold tracking-[0.08em] text-white">RF HEALTH</p>
          <p className="mt-[4px] truncate text-[12px] text-brand-navy-ink-2">
            {HOSPITAL.name} · {HOSPITAL.tagline}
          </p>
        </div>
      </header>

      <BrandVisual />

      <main className="flex min-h-0 flex-col items-center px-[16px] py-[24px] sm:px-[32px] sm:py-[40px] lg:h-full lg:overflow-y-auto lg:px-[40px] h-760:py-[16px]">
        {publicDemo && <PublicDemoBanner variant="pill" className="mb-[16px] hidden shrink-0 lg:flex" />}
        <div className="flex w-full flex-1 items-start justify-center lg:items-center">
          <LoginCard demoMode={demoMode} groups={groups} error={error} lastUsername={lastUsername} />
        </div>
        <p className="mt-[20px] flex shrink-0 items-center gap-[8px] text-[12px] text-brand-ink-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/rapdfly-logo.png" alt="" width={16} height={16} className="h-[16px] w-[16px] rounded-[3px]" />
          <span>
            RF Health by <span className="font-semibold tracking-[0.02em] text-brand-ink">RAPDFLY</span>
          </span>
        </p>
      </main>
      <Toaster flash={flash} />
    </div>
  );
}
