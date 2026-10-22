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
 * navy panel, the profile picker on the lit white surface beside it (below the
 * picker on phones and tablets).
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

function Fact({ label, value, tone = "dark" }: { label: string; value: string; tone?: "dark" | "light" }) {
  return (
    <div className="min-w-0">
      {/* Light: a solid token colour, since 70% opacity on the canvas fell below
          4.5:1 at 11px. */}
      <dt
        className={
          tone === "dark"
            ? "text-[11px] font-medium uppercase leading-[16px] tracking-[0.08em] text-brand-navy-ink-2"
            : "text-[11px] font-medium uppercase tracking-[0.08em] text-brand-ink-2"
        }
      >
        {label}
      </dt>
      <dd
        className={
          tone === "dark"
            ? "mt-[2px] break-words text-[13px] leading-[19px] text-brand-navy-ink"
            : "mt-[2px] break-words text-[13px] leading-[18px]"
        }
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * The client hospital this workspace belongs to: name and logo always, its
 * details on a two-column sheet that short desktop windows shed. Every value
 * is the hospital profile's own, exactly as stored.
 */
function HospitalWorkspace({ tone = "dark" }: { tone?: "dark" | "light" }) {
  const dark = tone === "dark";
  return (
    <section
      aria-label="Hospital workspace"
      className={
        dark
          ? "rounded-[14px] border border-brand-navy-line bg-brand-navy-2/70 px-[20px] py-[16px] text-brand-navy-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.04),0_12px_28px_-16px_rgb(0_0_0/0.55)] h-680:py-[12px] h-600:py-[10px]"
          : "rounded-[12px] border border-brand-line bg-brand-canvas p-[16px] text-brand-ink-2"
      }
    >
      <p
        className={
          dark
            ? "text-[11px] font-semibold uppercase leading-[16px] tracking-[0.1em] text-brand-navy-ink-2"
            : "text-[11px] font-medium uppercase tracking-[0.08em] text-brand-ink-3"
        }
      >
        Hospital workspace
      </p>
      <div className="mt-[12px] flex items-center gap-[12px] h-760:mt-[10px] h-680:mt-[8px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={HOSPITAL.logoUrl}
          alt=""
          width={36}
          height={36}
          className="h-[36px] w-[36px] shrink-0 rounded-[6px] object-contain h-680:h-[32px] h-680:w-[32px]"
        />
        <div className="min-w-0">
          <p
            className={
              dark
                ? "text-[15px] font-semibold leading-[20px] tracking-[-0.01em] text-white"
                : "text-[14px] font-semibold text-brand-ink"
            }
          >
            {HOSPITAL.name}
          </p>
          <p className={dark ? "mt-[1px] text-[12px] leading-[16px] text-brand-navy-ink-2" : "text-[12px] opacity-80"}>
            {HOSPITAL.tagline}
          </p>
        </div>
      </div>
      <dl
        className={
          dark
            ? "mt-[14px] grid grid-cols-1 gap-y-[10px] border-t border-brand-navy-line pt-[14px] min-[420px]:grid-cols-[1.4fr_1fr] min-[420px]:gap-x-[24px] h-760:mt-[10px] h-760:gap-y-[6px] h-760:pt-[10px] h-680:hidden"
            : "mt-[16px] grid grid-cols-1 gap-y-[12px] border-t border-brand-line pt-[16px] sm:grid-cols-[1.5fr_1fr] sm:gap-x-[24px]"
        }
      >
        <div className={dark ? "min-[420px]:row-span-2" : "sm:row-span-2"}>
          <Fact label="Location" value={HOSPITAL.address} tone={tone} />
        </div>
        <Fact label="Registration" value={HOSPITAL.regNo} tone={tone} />
        <Fact label="Front Desk" value={HOSPITAL.phone} tone={tone} />
      </dl>
    </section>
  );
}

/**
 * The navy brand panel: product story above, hospital identity and the
 * platform footer below. Nothing in it is interactive, so it can sit after
 * the picker on phones without changing the keyboard order. On lg and up it
 * never scrolls: short windows shed the paragraph, then the feature grid,
 * then the hospital details, and always keep the headline, the hospital name
 * and logo, and the footer brand.
 */
function BrandPanel() {
  return (
    <aside className="login-brand-panel relative order-last flex flex-col overflow-hidden px-[20px] py-[32px] text-brand-navy-ink sm:px-[32px] sm:py-[40px] lg:order-none lg:w-[40%] lg:shrink-0 lg:px-[40px] lg:py-[44px] xl:px-[48px] xl:py-[48px] h-860:py-[28px] h-680:py-[22px] h-600:py-[18px]">
      <div className="relative">
        <p className="inline-flex items-center gap-[8px] rounded-full border border-brand-navy-line bg-white/[0.03] py-[5px] pl-[10px] pr-[12px] text-[11px] font-semibold uppercase leading-[16px] tracking-[0.12em] text-brand-navy-ink-2 h-680:py-[3px]">
          <Activity size={14} strokeWidth={2} aria-hidden className="text-brand-navy-accent" />
          Healthcare Management Platform
        </p>
        {/* The picker heading is the page h1 at every width, so the tagline is
            a styled paragraph. */}
        <p className="mt-[20px] text-[26px] font-semibold leading-[1.15] tracking-[-0.025em] text-white sm:text-[30px] xl:text-[34px] min-[1600px]:text-[36px] h-860:mt-[16px] h-860:text-[28px] h-760:mt-[12px] h-760:text-[24px] h-680:text-[22px]">
          <span className="block">Smarter Healthcare.</span>
          <span className="block text-brand-navy-accent">One Connected Platform.</span>
        </p>
        <p className="mt-[14px] max-w-[440px] text-[15px] leading-[24px] text-brand-navy-ink-2 h-760:hidden max-xl:[@media(max-height:960px)]:hidden">
          Securely manage patients, clinical workflows, hospital operations and healthcare data
          from one unified platform.
        </p>

        <ul className="mt-[28px] grid max-w-[480px] grid-cols-1 gap-[10px] min-[420px]:grid-cols-2 min-[420px]:gap-x-[16px] h-860:mt-[20px] h-860:gap-y-[8px] h-760:mt-[16px] h-680:hidden max-xl:[@media(max-height:780px)]:hidden">
          {FEATURES.map(({ icon: Icon, label }) => (
            <li key={label} className="flex min-w-0 items-center gap-[12px] text-[13px] font-medium leading-[18px] text-brand-navy-ink xl:text-[14px]">
              <span className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[10px] border border-brand-navy-line bg-gradient-to-b from-white/[0.06] to-white/[0.02] shadow-[inset_0_1px_0_rgb(255_255_255/0.05)] h-860:h-[32px] h-860:w-[32px]">
                <Icon size={17} strokeWidth={1.75} aria-hidden className="text-brand-navy-accent" />
              </span>
              <span className="min-w-0">{label}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="relative mt-[32px] lg:mt-auto lg:pt-[32px] h-860:pt-[20px] h-680:pt-[14px]">
        <HospitalWorkspace />
        <div className="mt-[28px] flex flex-wrap items-end justify-between gap-x-[16px] gap-y-[12px] border-t border-brand-navy-line pt-[20px] h-860:mt-[20px] h-860:pt-[14px] h-680:mt-[14px] h-680:pt-[10px] h-600:mt-[10px] h-600:pt-[8px]">
          <div>
            <p className="text-[13px] font-bold leading-[18px] tracking-[0.08em] text-white">RF HEALTH</p>
            <p className="mt-[2px] text-[12px] leading-[16px] text-brand-navy-ink-2">
              Enterprise Healthcare Management System
            </p>
          </div>
          <p className="flex shrink-0 items-center gap-[8px] text-[12px] leading-[16px] text-brand-navy-ink-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/rapdfly-logo.png" alt="" width={20} height={20} className="h-[20px] w-[20px] rounded-[4px]" />
            <span>
              Powered by <span className="font-semibold tracking-[0.02em] text-brand-navy-ink">RAPDFLY</span>
            </span>
          </p>
        </div>
      </div>
    </aside>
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
        {/* Header */}
        <header className="flex h-[64px] shrink-0 items-center justify-between gap-[16px] lg:h-[72px] h-860:h-[56px] h-600:h-[48px]">
          <div className="flex min-w-0 items-center gap-[12px]">
            <BrandMark size={34} />
            <div className="leading-none">
              <p className="text-[15px] font-bold tracking-[0.06em] text-brand-navy">RF HEALTH</p>
              <p className="mt-[4px] text-[11px] font-medium tracking-[0.06em] text-brand-ink-3">
                by RAPDFLY
              </p>
            </div>
          </div>
          <p className="flex h-[32px] shrink-0 items-center gap-[8px] rounded-full border border-brand-line bg-white px-[12px] text-[12px] font-medium text-brand-ink-2 shadow-[0_1px_2px_rgb(15_29_43/0.04)] sm:text-[13px] h-600:h-[28px]">
            <ShieldCheck size={16} strokeWidth={2} aria-hidden className="text-brand-accent" />
            <span className="hidden min-[360px]:inline">Secure Healthcare Platform</span>
            <span className="min-[360px]:hidden">Secure</span>
          </p>
        </header>

        {/* Application shell: one card, brand 40% and picker 60% side by side
            on lg and up; stacked below lg, picker first. */}
        <main className="flex min-h-0 flex-1 pb-[16px] sm:pb-[32px] lg:pb-[40px] h-860:pb-[16px] h-600:pb-[12px]">
          <div className="flex min-h-0 w-full flex-col overflow-hidden rounded-[20px] border border-brand-line bg-white shadow-[0_1px_2px_rgb(15_29_43/0.04),0_16px_40px_-20px_rgb(15_29_43/0.18)] lg:flex-row">
            <BrandPanel />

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
