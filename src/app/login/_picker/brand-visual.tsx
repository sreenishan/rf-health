import { Building2, FileHeart, ShieldCheck, Users } from "lucide-react";
import { BrandMark } from "./login-card";

const FEATURES = [
  { icon: Building2, label: ["Hospital", "Management"] },
  { icon: Users, label: ["Patient Care", "Management"] },
  { icon: FileHeart, label: ["EMR &", "Analytics"] },
  { icon: ShieldCheck, label: ["Secure &", "Compliant"] },
] as const;

/**
 * The sign-in page's left panel (lg and up): RF Health's brand, drawn in
 * code. A deep navy ground with a slow-moving blue light, a faint network of
 * nodes, the product name, the headline and promise, four feature tiles, a
 * photograph of the hospital in its own band below them that blends into the
 * ground, then the footer. A curved edge on the right melts into the light
 * sign-in side. Nothing in it is
 * interactive but the RAPDFLY link; motion stops under prefers-reduced-motion.
 * Short windows shed the photograph first, then the feature tiles, so the
 * panel never scrolls.
 */
export function BrandVisual() {
  return (
    <aside aria-label="RF Health" className="login-hero login-hero-edge relative z-10 -mr-[6px] hidden h-full min-h-0 flex-col overflow-hidden text-white lg:flex">
      <div aria-hidden className="login-hero-light" />
      <NetworkField />
      <CurvedEdge />

      <div className="login-rise relative z-10 flex h-full min-h-0 flex-col pl-[clamp(40px,4.5vw,96px)] pr-[clamp(48px,5vw,110px)] pt-[44px] pb-[32px] h-760:pt-[28px] h-760:pb-[20px]">
        <div className="flex items-center gap-[14px]">
          <BrandMark size={52} />
          <div className="leading-none">
            <p className="text-[24px] font-bold tracking-[0.04em]">RF HEALTH</p>
            <p className="mt-[6px] text-[15px] font-medium tracking-[0.08em] text-login-hero-ink-2">by RAPDFLY</p>
          </div>
        </div>

        <div className="mt-[clamp(32px,9vh,96px)] max-w-[720px] h-760:mt-[24px]">
          <h2 className="text-[clamp(28px,2.5vw,44px)] font-bold leading-[1.15] tracking-[-0.02em]">
            Transforming Healthcare
            <span className="block">
              Through <span className="login-hero-highlight">Smart Digital Solutions</span>
            </span>
          </h2>
          <p className="mt-[28px] text-[clamp(17px,1.3vw,21px)] font-semibold text-white/90 h-760:mt-[18px]">
            Secure. Scalable. Intelligent.
          </p>
          <p className="mt-[6px] max-w-[440px] text-[clamp(15px,1.15vw,19px)] leading-[1.5] text-login-hero-ink-2">
            A next-generation healthcare platform for better care and healthier lives.
          </p>
        </div>

        <ul className="login-features mt-[clamp(24px,5vh,56px)] grid max-w-[600px] grid-cols-4 gap-[12px]" aria-label="Highlights">
          {FEATURES.map(({ icon: Icon, label }) => (
            <li key={label.join(" ")} className="flex flex-col items-center text-center">
              <span className="flex h-[60px] w-[60px] items-center justify-center rounded-[16px] border border-login-hero-line bg-white/[0.04] text-login-hero-accent shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]">
                <Icon size={28} strokeWidth={1.6} aria-hidden />
              </span>
              <span className="mt-[12px] text-[14px] font-medium leading-[1.3] text-white/90">
                {label[0]}
                <span className="block">{label[1]}</span>
              </span>
            </li>
          ))}
        </ul>

        <HospitalPhoto />

        <footer className="mt-auto flex items-center gap-[16px] pt-[24px] text-[13px] text-login-hero-ink-2">
          <a
            href="https://www.rapdfly.com"
            target="_blank"
            rel="noopener noreferrer"
            className="login-focus inline-flex items-center gap-[8px] text-login-hero-accent hover:text-white"
          >
            <GlobeIcon />
            www.rapdfly.com
          </a>
          <span aria-hidden className="h-[16px] w-px bg-white/25" />
          <span>
            A Product of <span className="font-bold tracking-[0.04em] text-[#ff5a68]">RAPDFLY</span>
          </span>
        </footer>
      </div>
    </aside>
  );
}

function GlobeIcon() {
  return (
    <svg aria-hidden focusable="false" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="12" cy="12" r="9.5" />
      <path d="M2.5 12h19M12 2.5c2.6 2.8 3.9 6 3.9 9.5S14.6 18.7 12 21.5M12 2.5C9.4 5.3 8.1 8.5 8.1 12s1.3 6.7 3.9 9.5" />
    </svg>
  );
}

/** The light side's colour bulging into the panel: an organic curve down the right edge. */
function CurvedEdge() {
  const edge = "M86 0C40 120 18 260 34 420c14 140 70 230 58 370-8 90-34 150-52 210";
  return (
    <svg
      aria-hidden
      focusable="false"
      viewBox="0 0 120 1000"
      preserveAspectRatio="none"
      overflow="visible"
      className="pointer-events-none absolute inset-y-0 right-0 z-20 h-full w-[clamp(64px,7vw,150px)]"
    >
      <path d={`${edge}H140V0Z`} fill="var(--color-login-canvas)" />
      <path d={edge} fill="none" stroke="rgb(96 196 255 / 0.45)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A faint constellation of linked nodes across the top half; a few nodes pulse. */
function NetworkField() {
  const nodes: [number, number][] = [
    [60, 120], [180, 70], [310, 150], [450, 90], [560, 190], [700, 110], [820, 210], [250, 260], [620, 300], [90, 330], [400, 340],
  ];
  const links: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [2, 7], [7, 10], [4, 8], [9, 7], [10, 8], [0, 9]];
  return (
    <svg
      aria-hidden
      focusable="false"
      viewBox="0 0 900 420"
      preserveAspectRatio="xMidYMin slice"
      className="pointer-events-none absolute inset-x-0 top-0 h-[60%] w-full opacity-60"
    >
      {links.map(([a, b]) => (
        <line key={`${a}-${b}`} x1={nodes[a][0]} y1={nodes[a][1]} x2={nodes[b][0]} y2={nodes[b][1]} stroke="rgb(120 190 255 / 0.12)" strokeWidth="1" />
      ))}
      {nodes.map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={i % 3 === 0 ? 2.6 : 1.8}
          fill="rgb(140 210 255 / 0.55)"
          className={i % 3 === 0 ? "login-node" : undefined}
          style={{ animationDelay: `${i * 0.7}s` }}
        />
      ))}
    </svg>
  );
}

/**
 * The hospital: a photograph of RF Multi Speciality Hospital (owner supplied,
 * 28 Nov 2026) in its own band between the feature tiles and the footer, bled
 * to the panel's edges and faded into the navy at the top and bottom. It takes
 * the height left over, so it never runs under the tiles or the footer at any
 * window size (it used to sit behind them, owner 29 Nov 2026). Decorative (the
 * panel is labelled RF Health); hidden on short windows with the scene rule in
 * login.css, when the footer keeps to the foot by its own mt-auto.
 */
function HospitalPhoto() {
  return (
    <div
      aria-hidden
      className="login-scene pointer-events-none relative -ml-[clamp(40px,4.5vw,96px)] -mr-[clamp(48px,5vw,110px)] mt-[clamp(12px,3vh,36px)] min-h-0 flex-1"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/rf-hospital.webp"
        alt=""
        width={1600}
        height={900}
        decoding="async"
        fetchPriority="high"
        className="absolute inset-0 h-full w-full object-cover object-[50%_26%] [mask-image:linear-gradient(to_bottom,transparent_0%,black_10%,black_84%,transparent_100%)]"
      />
    </div>
  );
}
