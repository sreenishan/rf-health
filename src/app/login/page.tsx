import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db, appUser } from "@/lib/db";
import { ensureSeeded, resetAllowed } from "@/lib/db/bootstrap";
import { HOSPITAL, ROLE_LABEL } from "@/lib/constants";
import { Activity, Building2, FileText, KeyRound, Lock, LogIn, ShieldCheck, Users } from "lucide-react";
import { UserPicker } from "./user-picker";
import { signIn } from "@/app/actions/session";
import { isDemoMode, landingFor } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { Toaster } from "@/components/toaster";
import { SubmitButton } from "@/components/ui/submit-button";

export const dynamic = "force-dynamic";

/**
 * Sign-in. The RF Health platform's front door: brand and product story on a
 * navy panel, the profile picker on the lit white surface beside it.
 *
 * Staff sign in with a username and password (the `signIn` action). In demo
 * mode the page also shows one-click profile cards, which post `loginAs`;
 * the server refuses those when demo mode is off.
 */

/** What each login can actually do, in the fewest words that stay accurate. */
const ROLE_SCOPE: Record<string, string> = {
  front_desk: "Registration, OPD booking, admission and bed allotment",
  doctor: "Consultations, clinical notes, orders and discharge",
  nurse: "Vitals, nursing notes and ward observations",
  billing: "Charge posting, payer split and final billing",
  lab: "Pending samples, result entry and released reports",
  radiology: "Imaging worklist and reported studies",
  pharmacy: "Dispensing, stock and ward indents",
  insurance: "Pre-authorisation and claims",
  mrd: "Coding worklist and case records",
  // Clinical screens read-only (D-09): clinical records are written by clinical roles.
  admin: "Every screen (clinical records read-only), plus demo reset",
};

const FEATURES = [
  { icon: Users, label: "Patient Management" },
  { icon: FileText, label: "Clinical Records" },
  { icon: Building2, label: "Hospital Operations" },
  { icon: ShieldCheck, label: "Secure Healthcare Data" },
];

/** The RF Health logo, used as supplied, on a white tile with a hairline edge. */
function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-brand-line bg-white"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/rf-health-mark.png" alt="" width={size} height={size} style={{ width: size, height: size }} />
    </span>
  );
}

function Fact({ label, value, tone }: { label: string; value: string; tone: "dark" | "light" }) {
  return (
    <div className="min-w-0">
      {/* Light: a solid token colour, since 70% opacity on the canvas fell below
          4.5:1 at 11px. */}
      <dt
        className={
          tone === "dark"
            ? "text-[11px] font-medium uppercase tracking-[0.08em] opacity-70"
            : "text-[11px] font-medium uppercase tracking-[0.08em] text-brand-ink-2"
        }
      >
        {label}
      </dt>
      <dd className="mt-[2px] text-[13px] leading-[18px]">{value}</dd>
    </div>
  );
}

/** The client hospital this workspace belongs to — kept, but kept quiet. */
function HospitalWorkspace({ tone }: { tone: "dark" | "light" }) {
  const dark = tone === "dark";
  return (
    <section
      aria-label="Hospital workspace"
      className={
        dark
          ? "rounded-[12px] border border-brand-navy-line bg-brand-navy-2/60 px-[20px] py-[16px] text-brand-navy-ink h-680:py-[12px]"
          : "rounded-[12px] border border-brand-line bg-brand-canvas p-[16px] text-brand-ink-2"
      }
    >
      <p
        className={
          dark
            ? "text-[11px] font-medium uppercase tracking-[0.08em] text-brand-navy-ink-2"
            : "text-[11px] font-medium uppercase tracking-[0.08em] text-brand-ink-3"
        }
      >
        Hospital workspace
      </p>
      <div className="mt-[12px] flex items-center gap-[12px] h-680:mt-[8px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={HOSPITAL.logoUrl}
          alt=""
          width={32}
          height={32}
          className="h-[32px] w-[32px] shrink-0 object-contain"
        />
        <div className="min-w-0">
          <p className={dark ? "text-[14px] font-semibold text-white" : "text-[14px] font-semibold text-brand-ink"}>
            {HOSPITAL.name}
          </p>
          <p className="text-[12px] opacity-80">{HOSPITAL.tagline}</p>
        </div>
      </div>
      <dl
        className={
          dark
            ? "mt-[12px] grid grid-cols-[1.5fr_1fr] gap-x-[24px] gap-y-[8px] border-t border-brand-navy-line pt-[12px] h-680:hidden"
            : "mt-[16px] grid grid-cols-1 gap-y-[12px] border-t border-brand-line pt-[16px] sm:grid-cols-[1.5fr_1fr] sm:gap-x-[24px]"
        }
      >
        <div className="row-span-2">
          <Fact label="Location" value={HOSPITAL.address} tone={tone} />
        </div>
        <Fact label="Registration" value={HOSPITAL.regNo} tone={tone} />
        <Fact label="Front Desk" value={HOSPITAL.phone} tone={tone} />
      </dl>
    </section>
  );
}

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
  // Disabled accounts get no card (loginAs refuses them anyway).
  const users = await db.select().from(appUser).where(eq(appUser.active, true));
  const demoMode = await isDemoMode();
  const flash = await readFlash();

  // Every active login gets a card, the administrator included (owner
  // decision, 14 Oct 2026). Where Reset Demo is switched off (the default, and
  // always on production), the administrator's card does not promise it.
  const profiles = users.map((u) => ({
    id: u.id,
    name: u.name,
    roleLabel: ROLE_LABEL[u.role] ?? u.role,
    scope: u.role === "admin" && !resetAllowed() ? "Every screen (clinical records read-only), the masters and user accounts" : (ROLE_SCOPE[u.role] ?? ""),
    landing: landingFor(u.role),
  }));

  return (
    <div className="min-h-dvh bg-brand-canvas font-[family-name:var(--font-brand)] text-brand-ink lg:flex lg:h-dvh lg:items-center lg:overflow-hidden">
      {/* Capped at 1440 x 1180 and centred, so a 4K screen gets a balanced
          window rather than a stretched one. */}
      <div className="mx-auto flex min-h-dvh w-full max-w-[1440px] flex-col px-[16px] sm:px-[32px] lg:h-full lg:max-h-[1180px] lg:min-h-0 lg:px-[40px]">
        {/* ── Header ─────────────────────────────────────────────────────── */}
        <header className="flex h-[64px] shrink-0 items-center justify-between gap-[16px] lg:h-[72px] h-860:h-[56px] h-600:h-[48px]">
          <div className="flex items-center gap-[12px]">
            <BrandMark />
            <div className="leading-none">
              <p className="text-[15px] font-bold tracking-[0.04em] text-brand-navy">RF HEALTH</p>
              <p className="mt-[3px] text-[11px] font-medium tracking-[0.06em] text-brand-ink-3">
                by RAPDFLY
              </p>
            </div>
          </div>
          <p className="flex items-center gap-[8px] text-[13px] font-medium text-brand-ink-2">
            <ShieldCheck size={16} strokeWidth={2} aria-hidden className="text-brand-accent" />
            <span className="hidden sm:inline">Secure Healthcare Platform</span>
            <span className="sm:hidden">Secure</span>
          </p>
        </header>

        {/* ── Application shell ──────────────────────────────────────────── */}
        <main className="flex min-h-0 flex-1 pb-[16px] sm:pb-[32px] lg:pb-[40px] h-860:pb-[16px] h-600:pb-[12px]">
          <div className="flex min-h-0 w-full overflow-hidden rounded-[16px] border border-brand-line bg-white shadow-[0_1px_2px_rgb(15_29_43/0.04),0_8px_24px_-12px_rgb(15_29_43/0.12)]">
            {/* Brand panel — desktop only; phones get straight to the picker. */}
            <aside className="relative hidden w-[40%] shrink-0 flex-col bg-brand-navy px-[40px] py-[48px] text-brand-navy-ink lg:flex xl:px-[48px] h-860:py-[28px] h-680:py-[24px]">
              <div>
                <p className="flex items-center gap-[8px] text-[11px] font-semibold uppercase tracking-[0.12em] text-brand-navy-ink-2">
                  <Activity size={14} strokeWidth={2} aria-hidden className="text-brand-navy-accent" />
                  Healthcare Management Platform
                </p>
                {/* The picker heading is the page h1 at every width (this panel is
                    hidden on phones), so the tagline is a styled paragraph. */}
                <p className="mt-[24px] text-[28px] font-semibold leading-[1.2] tracking-[-0.02em] text-white xl:text-[32px] min-[1600px]:text-[34px] h-860:mt-[16px] h-760:mt-[12px] h-760:text-[24px] h-680:text-[22px]">
                  Smarter Healthcare.
                  <br />
                  One Connected Platform.
                </p>
                <p className="mt-[16px] max-w-[440px] text-[15px] leading-[24px] text-brand-navy-ink-2 h-760:hidden max-xl:[@media(max-height:960px)]:hidden">
                  Securely manage patients, clinical workflows, hospital operations and healthcare data
                  from one unified platform.
                </p>

                <ul className="mt-[32px] grid max-w-[460px] grid-cols-2 gap-[12px] h-860:mt-[24px] h-860:gap-y-[8px] h-760:mt-[20px] h-680:hidden max-xl:[@media(max-height:780px)]:hidden">
                  {FEATURES.map(({ icon: Icon, label }) => (
                    <li key={label} className="flex items-center gap-[10px] text-[13px] leading-[18px] text-brand-navy-ink xl:gap-[12px] xl:text-[14px]">
                      <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-[8px] border border-brand-navy-line bg-brand-navy-2">
                        <Icon size={16} strokeWidth={1.75} aria-hidden className="text-brand-navy-accent" />
                      </span>
                      {label}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-auto pt-[40px] h-860:pt-[24px] h-680:pt-[16px]">
                <HospitalWorkspace tone="dark" />
                <div className="mt-[32px] flex items-end justify-between gap-[16px] border-t border-brand-navy-line pt-[24px] h-860:mt-[24px] h-860:pt-[16px] h-680:mt-[16px] h-680:pt-[12px]">
                  <div>
                    <p className="text-[13px] font-bold tracking-[0.06em] text-white">RF HEALTH</p>
                    <p className="mt-[2px] text-[12px] text-brand-navy-ink-2">
                      Enterprise Healthcare Management System
                    </p>
                  </div>
                  <p className="flex shrink-0 items-center gap-[8px] text-[12px] text-brand-navy-ink-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/brand/rapdfly-logo.png" alt="" width={20} height={20} className="h-[20px] w-[20px] rounded-[4px]" />
                    <span>
                      Powered by <span className="font-semibold text-brand-navy-ink">RAPDFLY</span>
                    </span>
                  </p>
                </div>
              </div>
            </aside>

            {/* Profile picker */}
            <section className="flex min-h-0 min-w-0 flex-1 flex-col px-[20px] py-[28px] sm:px-[40px] sm:py-[40px] xl:px-[64px] xl:py-[48px] h-860:py-[24px] h-680:py-[16px] h-600:py-[12px]">
              <div className="mx-auto flex min-h-0 w-full max-w-[680px] flex-1 flex-col">
                <p className="text-[13px] font-medium text-brand-accent h-680:hidden">Welcome back</p>
                <h1 className="mt-[4px] text-[26px] font-semibold leading-[1.2] tracking-[-0.02em] text-brand-ink sm:text-[30px] h-860:text-[26px] h-680:mt-0 h-680:text-[22px]">
                  {demoMode ? "Select your workspace" : "Sign in"}
                </h1>
                <p className="mt-[8px] text-[14px] leading-[22px] text-brand-ink-2 h-860:mt-[4px] h-680:hidden lg:[main:has(details[open])_&]:hidden">
                  {demoMode ? (
                    <>
                      Choose a profile to continue to RF Health.
                      <span className="text-brand-ink-3"> {profiles.length} profiles available.</span>
                    </>
                  ) : (
                    "Use your RF Health username and password."
                  )}
                </p>

                {error === "invalid" && (
                  <p
                    role="alert"
                    className="mt-[16px] rounded-[10px] border border-critical-border bg-critical-soft px-[14px] py-[10px] text-[13px] font-medium text-critical"
                  >
                    That username and password do not match. Check them and try again.
                  </p>
                )}

                {demoMode ? (
                  <>
                    <div className="mt-[24px] flex min-h-0 flex-1 flex-col h-860:mt-[16px] h-680:mt-[12px]">
                      <UserPicker users={profiles} />
                    </div>
                    <details className="group mt-[16px] shrink-0 h-860:mt-[12px] h-680:mt-[8px]" open={error === "invalid"}>
                      <summary className="login-focus inline-flex cursor-pointer list-none items-center gap-[6px] rounded-[6px] text-[13px] font-medium text-brand-accent hover:underline">
                        <KeyRound size={14} strokeWidth={2} aria-hidden />
                        Sign in with a username and password
                      </summary>
                      <PasswordForm username={lastUsername} compact />
                    </details>
                  </>
                ) : (
                  <div className="mt-[24px] max-w-[440px]">
                    <PasswordForm username={lastUsername} />
                  </div>
                )}

                <div className="mt-[24px] lg:hidden">
                  <HospitalWorkspace tone="light" />
                </div>

                <footer className="mt-[20px] flex shrink-0 flex-col gap-[8px] border-t border-brand-line pt-[16px] sm:flex-row sm:items-center sm:justify-between h-860:mt-[12px] h-860:pt-[12px] h-680:hidden lg:[main:has(details[open])_&]:hidden">
                  <p className="flex items-center gap-[8px] text-[13px] text-brand-ink-2">
                    <Lock size={14} strokeWidth={2} aria-hidden className="text-brand-ink-3" />
                    Secure access to your healthcare workspace
                  </p>
                  <p className="text-[12px] text-brand-ink-3">
                    {demoMode ? "Demo environment • One-click sign-in is on" : "Sessions end after 12 hours"}
                  </p>
                </footer>
              </div>
            </section>
          </div>
        </main>
      </div>
      <Toaster flash={flash} />
    </div>
  );
}

/** Username and password. Plain HTML form posting to the signIn action. */
function PasswordForm({ username, compact = false }: { username?: string; compact?: boolean }) {
  const input =
    "login-focus h-[44px] w-full rounded-[10px] border border-brand-line bg-white px-[14px] text-[14px] text-brand-ink placeholder:text-brand-ink-3 hover:border-[#cfd7e0] focus:border-brand-accent focus:outline-none h-860:h-[40px]";
  return (
    <form action={signIn} className={compact ? "mt-[12px] grid gap-[10px] sm:grid-cols-[1fr_1fr_auto] sm:items-end" : "grid gap-[14px]"}>
      <label className="block">
        <span className="mb-[6px] block text-[13px] font-medium text-brand-ink-2">Username</span>
        <input
          name="username"
          required
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={username}
          className={input}
        />
      </label>
      <label className="block">
        <span className="mb-[6px] block text-[13px] font-medium text-brand-ink-2">Password</span>
        <input name="password" type="password" required autoComplete="current-password" className={input} />
      </label>
      <SubmitButton
        unstyled
        className="login-focus inline-flex h-[44px] items-center justify-center gap-[8px] rounded-[10px] h-860:h-[40px] bg-brand-accent px-[20px] text-[14px] font-semibold text-white hover:bg-accent-hover"
      >
        <LogIn size={16} strokeWidth={2} aria-hidden />
        Sign In
      </SubmitButton>
    </form>
  );
}
