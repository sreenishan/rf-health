import { db, appUser } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { HOSPITAL, ROLE_LABEL } from "@/lib/constants";
import { Activity, Building2, FileText, KeyRound, LogIn, ShieldCheck, Users } from "lucide-react";
import { UserPicker } from "./user-picker";
import { signIn } from "@/app/actions/session";
import { isDemoMode, landingFor } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { Toaster } from "@/components/toaster";
import { DEMO_ROLE_ORDER } from "@/lib/demo-roles";

export const dynamic = "force-dynamic";

/**
 * Sign-in. The RF Health platform's front door: brand and product story on a
 * navy panel, the profile picker on the lit white surface beside it.
 *
 * In demo mode the right side is Demo Access: one card per role, each posting
 * the `loginAs` action that signs in and opens that role's landing screen.
 * Username and password sit behind a quiet toggle. With demo mode off, the
 * password form is the whole right side.
 */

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

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-[0.08em] opacity-70">{label}</dt>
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
          ? "rounded-[12px] border border-brand-navy-line bg-brand-navy-2/60 px-[20px] py-[16px] text-brand-navy-ink"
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
      <div className="mt-[12px] flex items-center gap-[12px]">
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
            ? "mt-[12px] grid grid-cols-[1.5fr_1fr] gap-x-[24px] gap-y-[8px] border-t border-brand-navy-line pt-[12px]"
            : "mt-[16px] grid grid-cols-1 gap-y-[12px] border-t border-brand-line pt-[16px] sm:grid-cols-[1.5fr_1fr] sm:gap-x-[24px]"
        }
      >
        <div className="row-span-2">
          <Fact label="Location" value={HOSPITAL.address} />
        </div>
        <Fact label="Registration" value={HOSPITAL.regNo} />
        <Fact label="Front Desk" value={HOSPITAL.phone} />
      </dl>
    </section>
  );
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; u?: string }>;
}) {
  await ensureSeeded();
  const { error, u: lastUsername } = await searchParams;
  const users = await db.select().from(appUser);
  const demoMode = await isDemoMode();
  const flash = await readFlash();

  const rank = (role: string) => (DEMO_ROLE_ORDER.indexOf(role) + 1 || 99);
  const profiles = users
    .map((u) => ({
      id: u.id,
      name: u.name,
      role: u.role,
      roleLabel: ROLE_LABEL[u.role] ?? u.role,
      landing: landingFor(u.role),
    }))
    .sort((a, b) => rank(a.role) - rank(b.role));

  return (
    <div className="flex min-h-dvh flex-col bg-brand-canvas font-[family-name:var(--font-brand)] text-brand-ink">
      {/* Capped at 1560px and centred both ways, so large screens get a
          balanced window rather than a stretched panel. The page scrolls
          naturally when a screen is short; nothing inside it does. */}
      <div className="mx-auto flex w-full max-w-[1560px] flex-1 flex-col justify-center px-[16px] sm:px-[32px] lg:px-[48px]">
        {/* ── Header ─────────────────────────────────────────────────────── */}
        <header className="flex h-[64px] shrink-0 items-center justify-between gap-[16px] lg:h-[72px]">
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
            <ShieldCheck size={16} strokeWidth={2} aria-hidden className="text-brand-blue" />
            <span className="hidden sm:inline">Secure Healthcare Platform</span>
            <span className="sm:hidden">Secure</span>
          </p>
        </header>

        {/* ── Application shell ──────────────────────────────────────────── */}
        <main className="flex pb-[16px] sm:pb-[32px] lg:pb-[48px]">
          <div className="flex w-full overflow-hidden rounded-[16px] border border-brand-line bg-white shadow-[0_1px_2px_rgb(15_29_43/0.04),0_8px_24px_-12px_rgb(15_29_43/0.12)]">
            {/* Brand panel — desktop only; phones get straight to the picker. */}
            <aside className="relative hidden w-[42%] max-w-[620px] shrink-0 flex-col bg-brand-navy px-[40px] py-[48px] text-brand-navy-ink lg:flex xl:px-[48px] [@media(max-height:860px)]:py-[28px]">
              <div>
                <p className="flex items-center gap-[8px] text-[11px] font-semibold uppercase tracking-[0.12em] text-brand-navy-ink-2">
                  <Activity size={14} strokeWidth={2} aria-hidden className="text-[#7fb0e8]" />
                  Healthcare Management Platform
                </p>
                <h1 className="mt-[24px] text-[28px] font-semibold leading-[1.2] tracking-[-0.02em] text-white xl:text-[32px] min-[1600px]:text-[34px] [@media(max-height:860px)]:mt-[16px]">
                  Smarter Healthcare.
                  <br />
                  One Connected Platform.
                </h1>
                <p className="mt-[16px] max-w-[440px] text-[15px] leading-[24px] text-brand-navy-ink-2">
                  Securely manage patients, clinical workflows, hospital operations and healthcare data
                  from one unified platform.
                </p>

                <ul className="mt-[32px] grid max-w-[460px] grid-cols-2 gap-[12px] [@media(max-height:860px)]:mt-[24px] [@media(max-height:860px)]:gap-y-[8px]">
                  {FEATURES.map(({ icon: Icon, label }) => (
                    <li key={label} className="flex items-center gap-[10px] text-[13px] leading-[18px] text-brand-navy-ink xl:gap-[12px] xl:text-[14px]">
                      <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-[8px] border border-brand-navy-line bg-brand-navy-2">
                        <Icon size={16} strokeWidth={1.75} aria-hidden className="text-[#9cc3ee]" />
                      </span>
                      {label}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-[40px] [@media(max-height:860px)]:pt-[24px]">
                <HospitalWorkspace tone="dark" />
              </div>
              <div className="mt-auto">
                <div className="mt-[32px] flex items-end justify-between gap-[16px] border-t border-brand-navy-line pt-[24px] [@media(max-height:860px)]:mt-[24px] [@media(max-height:860px)]:pt-[16px]">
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
            <section className="flex min-w-0 flex-1 flex-col px-[20px] py-[28px] sm:px-[40px] sm:py-[40px] xl:px-[56px] xl:py-[48px]">
              <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col justify-center">
                <p className="text-[13px] font-medium text-brand-blue">Welcome to RF HEALTH</p>
                <h2 className="mt-[4px] text-[26px] font-semibold leading-[1.2] tracking-[-0.02em] text-brand-ink sm:text-[30px]">
                  {demoMode ? "Demo Access" : "Sign in"}
                </h2>
                <p className="mt-[8px] max-w-[560px] text-[14px] leading-[22px] text-brand-ink-2">
                  {demoMode
                    ? "Select a role to explore the RF HEALTH healthcare management platform. You go straight to that role's workspace."
                    : "Use your RF Health username and password."}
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
                    <div className="mt-[24px]">
                      <UserPicker users={profiles} />
                    </div>
                    <details className="group mt-[20px] border-t border-brand-line pt-[16px]" open={error === "invalid"}>
                      <summary className="login-focus inline-flex cursor-pointer list-none items-center gap-[6px] rounded-[6px] text-[13px] font-medium text-brand-ink-2 hover:text-brand-blue">
                        <KeyRound size={14} strokeWidth={2} aria-hidden />
                        Use username and password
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

                <p className="mt-[20px] text-[12px] text-brand-ink-3">
                  {demoMode ? "Demo environment with sample hospital data" : "Sessions end after 12 hours"}
                </p>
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
    "login-focus h-[44px] w-full rounded-[10px] border border-brand-line bg-white px-[14px] text-[14px] text-brand-ink placeholder:text-brand-ink-3 hover:border-[#cfd7e0] focus:border-brand-blue focus:outline-none";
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
      <button
        type="submit"
        className="login-focus inline-flex h-[44px] items-center justify-center gap-[8px] rounded-[10px] bg-brand-blue px-[20px] text-[14px] font-semibold text-white hover:bg-accent-hover"
      >
        <LogIn size={16} strokeWidth={2} aria-hidden />
        Sign In
      </button>
    </form>
  );
}
