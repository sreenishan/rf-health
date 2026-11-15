import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db, appUser } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { isPublicDemo, manualResetAllowed } from "@/lib/deployment";
import { PublicDemoBanner } from "@/components/public-demo-banner";
import { HOSPITAL, ROLE_LABEL } from "@/lib/constants";
import { Activity, Building2, FileText, ShieldCheck, Users } from "lucide-react";
import { LoginRightPanel } from "./_picker/right-panel";
import { isDemoMode, landingFor } from "@/lib/auth";
import { readFlash } from "@/lib/flash";
import { Toaster } from "@/components/toaster";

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

function Fact({ label, value, nowrap = false }: { label: string; value: string; nowrap?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase leading-[16px] tracking-[0.08em] text-brand-navy-ink-2">
        {label}
      </dt>
      {/* Short codes (registration, phone) never break mid-token; the address
          wraps at word boundaries. */}
      <dd
        className={
          "mt-[2px] text-[13px] leading-[19px] text-brand-navy-ink " +
          (nowrap ? "whitespace-nowrap" : "break-words")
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
 * is the hospital profile's own, exactly as stored. On 1024-1279px windows,
 * where the panel is narrow, the address takes the full width and the two
 * short codes share the row below it, so neither code breaks.
 */
function HospitalWorkspace() {
  return (
    <section
      aria-label="Hospital workspace"
      className="rounded-[14px] border border-brand-navy-line bg-brand-navy-2/70 px-[20px] py-[16px] text-brand-navy-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.04),0_12px_28px_-16px_rgb(0_0_0/0.55)] lg:max-xl:px-[16px] h-680:py-[12px] h-600:py-[10px]"
    >
      <p className="text-[11px] font-semibold uppercase leading-[16px] tracking-[0.1em] text-brand-navy-ink-2">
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
          <p className="text-[15px] font-semibold leading-[20px] tracking-[-0.01em] text-white">{HOSPITAL.name}</p>
          <p className="mt-[1px] text-[12px] leading-[16px] text-brand-navy-ink-2">{HOSPITAL.tagline}</p>
        </div>
      </div>
      <dl className="mt-[14px] grid grid-cols-1 gap-y-[10px] border-t border-brand-navy-line pt-[14px] min-[420px]:grid-cols-[1.4fr_1fr] min-[420px]:gap-x-[24px] lg:max-xl:grid-cols-[auto_1fr] lg:max-xl:gap-x-[20px] h-760:mt-[10px] h-760:gap-y-[6px] h-760:pt-[10px] h-680:hidden">
        <div className="min-[420px]:row-span-2 lg:max-xl:col-span-2 lg:max-xl:row-span-1">
          <Fact label="Location" value={HOSPITAL.address} />
        </div>
        <Fact label="Registration" value={HOSPITAL.regNo} nowrap />
        <Fact label="Front Desk" value={HOSPITAL.phone} nowrap />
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
        <p className="inline-flex items-center gap-[8px] rounded-full border border-brand-navy-line bg-white/[0.03] py-[5px] pl-[10px] pr-[12px] text-[11px] font-semibold uppercase leading-[16px] tracking-[0.12em] text-brand-navy-ink-2 lg:max-xl:gap-[6px] lg:max-xl:whitespace-nowrap lg:max-xl:pr-[10px] lg:max-xl:text-[10.5px] lg:max-xl:tracking-[0.08em] h-680:py-[3px]">
          <Activity size={14} strokeWidth={2} aria-hidden className="text-brand-navy-accent" />
          Healthcare Management Platform
        </p>
        {/* The picker heading is the page h1 at every width, so the tagline is
            a styled paragraph. */}
        <p className="mt-[20px] text-[26px] font-semibold leading-[1.15] tracking-[-0.025em] text-white sm:text-[30px] lg:text-[25px] xl:text-[28px] min-[1366px]:text-[32px] min-[1600px]:text-[36px] h-860:mt-[16px] h-860:text-[28px] lg:max-xl:h-860:text-[24px] h-760:mt-[12px] h-760:text-[24px] h-680:text-[22px]">
          <span className="block">Smarter Healthcare.</span>
          <span className="block text-brand-navy-accent">One Connected Platform.</span>
        </p>
        <p className="mt-[14px] max-w-[440px] text-[15px] leading-[24px] text-brand-navy-ink-2 h-760:hidden lg:max-[1365px]:[@media(max-height:1024px)]:hidden">
          Securely manage patients, clinical workflows, hospital operations and healthcare data
          from one unified platform.
        </p>

        <ul className="mt-[28px] grid max-w-[480px] grid-cols-1 gap-[10px] min-[420px]:grid-cols-2 min-[420px]:gap-x-[16px] h-860:mt-[20px] h-860:gap-y-[8px] h-760:mt-[16px] h-680:hidden lg:max-xl:[@media(max-height:780px)]:hidden">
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
  // always on production), the administrator's card does not promise it. On
  // the public demo (HMS_PUBLIC_DEMO=1) it says what stays locked there.
  const publicDemo = isPublicDemo();
  const adminScope = publicDemo
    ? "Every screen (clinical records read-only) and the masters; users and sign-in are view-only here"
    : manualResetAllowed()
      ? ROLE_SCOPE.admin
      : "Every screen (clinical records read-only), the masters and user accounts";
  const profiles = users.map((u) => ({
    id: u.id,
    name: u.name,
    roleLabel: ROLE_LABEL[u.role] ?? u.role,
    scope: u.role === "admin" ? adminScope : (ROLE_SCOPE[u.role] ?? ""),
    landing: landingFor(u.role),
  }));

  return (
    <div className="login-viewport min-h-dvh bg-brand-canvas font-[family-name:var(--font-brand)] text-brand-ink lg:flex lg:h-dvh lg:items-center lg:overflow-hidden">
      {/* Capped at 1440 x 1180 and centred, so a 4K screen gets a balanced
          window rather than a stretched one. */}
      <div className="mx-auto flex min-h-dvh w-full max-w-[1440px] flex-col px-[16px] sm:px-[32px] lg:h-full lg:max-h-[1180px] lg:min-h-0 lg:px-[40px]">
        {/* The public demo's banner (HMS_PUBLIC_DEMO=1), flush with the window's top edge; the page gutters are undone around it. */}
        {/* Below lg the page scrolls as a document: a full-width strip. From lg, where the page fits the window,
            the same words sit as a pill in the header row instead (below), taking no height from the card. */}
        {publicDemo && <PublicDemoBanner className="-mx-[16px] shrink-0 sm:-mx-[32px] lg:hidden" />}
        {/* Header */}
        <header className="flex h-[64px] shrink-0 items-center justify-between gap-[16px] lg:h-[72px] h-860:h-[56px] h-600:h-[48px]">
          <div className="flex min-w-0 items-center gap-[12px]">
            <BrandMark size={34} />
            <div className="whitespace-nowrap leading-none">
              <p className="text-[15px] font-bold tracking-[0.06em] text-brand-navy">RF HEALTH</p>
              <p className="mt-[4px] text-[11px] font-medium tracking-[0.06em] text-brand-ink-3">
                by RAPDFLY
              </p>
            </div>
          </div>
          {publicDemo && <PublicDemoBanner variant="pill" className="mx-auto hidden lg:flex" />}
          <p className="flex h-[32px] shrink-0 items-center gap-[8px] rounded-full border border-brand-line bg-white px-[12px] text-[12px] font-medium text-brand-ink-2 shadow-[0_1px_2px_rgb(15_29_43/0.04)] sm:text-[13px] h-600:h-[28px]">
            <ShieldCheck size={16} strokeWidth={2} aria-hidden className="text-brand-accent" />
            <span className="hidden min-[400px]:inline">Secure Healthcare Platform</span>
            <span className="min-[400px]:hidden">Secure</span>
          </p>
        </header>

        {/* Application shell: one card, brand 40% and picker 60% side by side
            on lg and up; stacked below lg, picker first. */}
        <main className="flex min-h-0 flex-1 pb-[16px] sm:pb-[32px] lg:pb-[40px] h-860:pb-[16px] h-600:pb-[12px]">
          <div className="flex min-h-0 w-full flex-col overflow-hidden rounded-[20px] border border-brand-line bg-white shadow-[0_1px_2px_rgb(15_29_43/0.04),0_16px_40px_-20px_rgb(15_29_43/0.18)] lg:flex-row">
            <BrandPanel />

            <LoginRightPanel demoMode={demoMode} profiles={profiles} error={error} lastUsername={lastUsername} />
          </div>
        </main>
      </div>
      <Toaster flash={flash} />
    </div>
  );
}
