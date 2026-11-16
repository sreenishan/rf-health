import { HOSPITAL } from "@/lib/constants";
import { BrandMark } from "./login-card";

/**
 * The sign-in page's left half (lg and up): RF Health's own visual, drawn in
 * code. A navy ground with a faint field of medical crosses, a heartbeat line
 * running through a ring of care, the product name, its subtitle and
 * tagline, and the hospital this workspace belongs to (from the hospital
 * constants). No image other than the RF Health and hospital logos already in
 * the app; nothing in it is interactive. Short windows shed the illustration
 * first, then the supporting line, so the panel never scrolls.
 */
export function BrandVisual() {
  return (
    <aside
      aria-label="RF Health"
      className="login-brand-panel relative hidden h-full min-h-0 flex-col overflow-hidden px-[48px] py-[44px] text-brand-navy-ink lg:flex xl:px-[64px] min-[1600px]:px-[88px] h-760:py-[28px]"
    >
      <CrossField />

      <div className="relative flex items-center gap-[12px]">
        <BrandMark size={36} />
        <div className="leading-none">
          <p className="text-[15px] font-bold tracking-[0.08em] text-white">RF HEALTH</p>
          <p className="mt-[4px] text-[11px] font-medium tracking-[0.06em] text-brand-navy-ink-2">by RAPDFLY</p>
        </div>
      </div>

      <div className="relative my-auto max-w-[560px] py-[32px] h-760:py-[16px]">
        <HeartbeatRing />
        <p className="mt-[28px] text-[12px] font-semibold uppercase tracking-[0.14em] text-brand-navy-accent h-760:mt-[16px]">
          Hospital Management System
        </p>
        <p className="mt-[12px] text-[36px] font-semibold leading-[1.1] tracking-[-0.025em] text-white xl:text-[36px] h-760:text-[30px]">
          RF Health
        </p>
        <p className="mt-[14px] text-[22px] font-medium leading-[1.3] tracking-[-0.015em] text-brand-navy-ink h-760:text-[19px]">
          Smarter healthcare.
          <span className="block text-brand-navy-accent">One connected platform.</span>
        </p>
        <p className="mt-[16px] max-w-[440px] text-[15px] leading-[24px] text-brand-navy-ink-2 h-760:hidden">
          Registration to discharge, the laboratory to the pharmacy, billing to the claim: every desk of the
          hospital on one record.
        </p>
      </div>

      <div className="relative flex items-center gap-[14px] rounded-[14px] border border-brand-navy-line bg-brand-navy-2/70 px-[18px] py-[14px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={HOSPITAL.logoUrl} alt="" width={36} height={36} className="h-[36px] w-[36px] shrink-0 rounded-[6px] bg-white object-contain" />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-brand-navy-ink-2">Hospital workspace</p>
          <p className="mt-[2px] text-[15px] font-semibold leading-[20px] text-white">{HOSPITAL.name}</p>
          <p className="text-[12px] leading-[16px] text-brand-navy-ink-2">{HOSPITAL.tagline}</p>
        </div>
      </div>
    </aside>
  );
}

/** A faint repeating field of small medical crosses, fading toward the copy. */
function CrossField() {
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" focusable="false">
      <defs>
        <pattern id="login-cross" width="44" height="44" patternUnits="userSpaceOnUse">
          <path d="M20 16h4v4h4v4h-4v4h-4v-4h-4v-4h4z" fill="rgb(255 255 255 / 0.05)" />
        </pattern>
        <radialGradient id="login-cross-fade" cx="100%" cy="0%" r="110%">
          <stop offset="0%" stopColor="#fff" stopOpacity="1" />
          <stop offset="70%" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id="login-cross-mask">
          <rect width="100%" height="100%" fill="url(#login-cross-fade)" />
        </mask>
      </defs>
      <rect width="100%" height="100%" fill="url(#login-cross)" mask="url(#login-cross-mask)" />
    </svg>
  );
}

/**
 * The illustration: a ring of care (two arcs in the accent teal) around a
 * medical cross, with a heartbeat line running through it. Shed on short
 * windows. Pure SVG in the brand's own colours.
 */
function HeartbeatRing() {
  return (
    <svg
      aria-hidden
      focusable="false"
      viewBox="0 0 480 160"
      className="block h-auto w-full max-w-[480px] text-brand-navy-accent h-760:hidden"
    >
      {/* The heartbeat line, behind the ring. */}
      <path
        d="M0 80 H150 L168 80 L180 46 L196 118 L210 62 L220 80 H260 L272 80 L284 54 L298 106 L310 80 H480"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Ring of care around the cross. */}
      <circle cx="240" cy="80" r="58" fill="rgb(8 35 48)" stroke="rgb(255 255 255 / 0.08)" strokeWidth="1" />
      <path d="M190 52 A58 58 0 0 1 268 29" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      <path d="M290 108 A58 58 0 0 1 212 131" fill="none" stroke="currentColor" strokeOpacity="0.6" strokeWidth="4" strokeLinecap="round" />
      <circle cx="240" cy="80" r="40" fill="rgb(255 255 255 / 0.04)" />
      <path d="M232 58h16v14h14v16h-14v14h-16v-14h-14v-16h14z" fill="#fff" />
      {/* Small satellite dots: the desks around the patient. */}
      <circle cx="104" cy="40" r="4" fill="currentColor" fillOpacity="0.5" />
      <circle cx="378" cy="124" r="4" fill="currentColor" fillOpacity="0.5" />
      <circle cx="398" cy="36" r="3" fill="#fff" fillOpacity="0.35" />
      <circle cx="78" cy="122" r="3" fill="#fff" fillOpacity="0.35" />
    </svg>
  );
}
