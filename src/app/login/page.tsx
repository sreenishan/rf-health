import { db, appUser } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { HOSPITAL, ROLE_LABEL } from "@/lib/constants";
import { Activity, Building2, FileText, Lock, ShieldCheck, Users } from "lucide-react";
import { UserPicker } from "./user-picker";

export const dynamic = "force-dynamic";

/**
 * Sign-in. The RF Health platform's front door: brand and product story on a
 * navy panel, the profile picker on the lit white surface beside it.
 *
 * Still a one-click profile picker. No password field; selecting a card posts
 * the same `loginAs` action to the same landing route as before.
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
  admin: "Every screen, plus demo reset",
};

/** Where each role lands — the first screen that role actually works on. */
const LANDING: Record<string, string> = {
  front_desk: "/opd",
  doctor: "/doctor",
  nurse: "/nurse",
  billing: "/billing",
  admin: "/dashboard",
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

export default async function LoginPage() {
  await ensureSeeded();
  const users = await db.select().from(appUser);

  const profiles = users.map((u) => ({
    id: u.id,
    name: u.name,
    roleLabel: ROLE_LABEL[u.role] ?? u.role,
    scope: ROLE_SCOPE[u.role] ?? "",
    landing: LANDING[u.role] ?? "/",
  }));

  return (
    <div className="min-h-dvh bg-brand-canvas font-[family-name:var(--font-brand)] text-brand-ink lg:flex lg:h-dvh lg:items-center lg:overflow-hidden">
      {/* Capped at 1440 x 1180 and centred, so a 4K screen gets a balanced
          window rather than a stretched one. */}
      <div className="mx-auto flex min-h-dvh w-full max-w-[1440px] flex-col px-[16px] sm:px-[32px] lg:h-full lg:max-h-[1180px] lg:min-h-0 lg:px-[40px]">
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
        <main className="flex min-h-0 flex-1 pb-[16px] sm:pb-[32px] lg:pb-[40px]">
          <div className="flex min-h-0 w-full overflow-hidden rounded-[16px] border border-brand-line bg-white shadow-[0_1px_2px_rgb(15_29_43/0.04),0_8px_24px_-12px_rgb(15_29_43/0.12)]">
            {/* Brand panel — desktop only; phones get straight to the picker. */}
            <aside className="relative hidden w-[40%] shrink-0 flex-col overflow-y-auto bg-brand-navy px-[40px] py-[48px] text-brand-navy-ink lg:flex xl:px-[48px] [@media(max-height:860px)]:py-[28px]">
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

              <div className="mt-auto pt-[40px] [@media(max-height:860px)]:pt-[24px]">
                <HospitalWorkspace tone="dark" />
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
            <section className="flex min-h-0 min-w-0 flex-1 flex-col px-[20px] py-[28px] sm:px-[40px] sm:py-[40px] xl:px-[64px] xl:py-[48px]">
              <div className="mx-auto flex min-h-0 w-full max-w-[680px] flex-1 flex-col">
                <p className="text-[13px] font-medium text-brand-blue">Welcome back</p>
                <h2 className="mt-[4px] text-[26px] font-semibold leading-[1.2] tracking-[-0.02em] text-brand-ink sm:text-[30px]">
                  Select your workspace
                </h2>
                <p className="mt-[8px] text-[14px] leading-[22px] text-brand-ink-2">
                  Choose a profile to continue to RF Health.
                  <span className="text-brand-ink-3"> {profiles.length} profiles available.</span>
                </p>

                <div className="mt-[24px] flex min-h-0 flex-1 flex-col">
                  <UserPicker users={profiles} />
                </div>

                <div className="mt-[24px] lg:hidden">
                  <HospitalWorkspace tone="light" />
                </div>

                <footer className="mt-[20px] flex shrink-0 flex-col gap-[8px] border-t border-brand-line pt-[16px] sm:flex-row sm:items-center sm:justify-between">
                  <p className="flex items-center gap-[8px] text-[13px] text-brand-ink-2">
                    <Lock size={14} strokeWidth={2} aria-hidden className="text-brand-ink-3" />
                    Secure access to your healthcare workspace
                  </p>
                  <p className="text-[12px] text-brand-ink-3">Demo environment • No password required</p>
                </footer>
              </div>
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
