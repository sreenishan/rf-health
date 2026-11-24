import type { ReactNode } from "react";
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
 * nodes, the product name, the headline and promise, four feature tiles, and
 * an illustrated hospital at the foot that blends into the ground. A curved
 * edge on the right melts into the light sign-in side. Nothing in it is
 * interactive but the RAPDFLY link; motion stops under prefers-reduced-motion.
 * Short windows shed the illustration first, then the feature tiles, so the
 * panel never scrolls.
 */
export function BrandVisual() {
  return (
    <aside aria-label="RF Health" className="login-hero login-hero-edge relative z-10 -mr-[6px] hidden h-full min-h-0 flex-col overflow-hidden text-white lg:flex">
      <div aria-hidden className="login-hero-light" />
      <NetworkField />
      <HospitalScene />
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
 * The hospital: a modern multi-wing building at dusk, lit windows, a glowing
 * cross, trees and a lit forecourt, with a flowing data line above it. Pure
 * SVG in the panel's blues; it fades into the ground at the top.
 */
function HospitalScene() {
  const windows = (x0: number, y0: number, cols: number, rows: number, w: number, h: number, gx: number, gy: number, seed: number) => {
    const out: ReactNode[] = [];
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const lit = (r * 7 + c * 3 + seed) % 5 !== 0;
        out.push(
          <rect
            key={`${x0}-${r}-${c}`}
            x={x0 + c * (w + gx)}
            y={y0 + r * (h + gy)}
            width={w}
            height={h}
            rx="1"
            fill={lit ? "url(#lh-window)" : "rgb(40 70 120 / 0.55)"}
          />
        );
      }
    return out;
  };
  return (
    <svg
      aria-hidden
      focusable="false"
      viewBox="0 0 900 420"
      preserveAspectRatio="xMidYMax slice"
      className="login-scene pointer-events-none absolute inset-x-0 bottom-[64px] h-[clamp(180px,34vh,460px)] w-full"
    >
      <defs>
        <linearGradient id="lh-window" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#d9efff" />
          <stop offset="100%" stopColor="#7cc2ff" />
        </linearGradient>
        <linearGradient id="lh-wall" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3b5f99" />
          <stop offset="100%" stopColor="#1a2f5c" />
        </linearGradient>
        <linearGradient id="lh-wall-dark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2a4680" />
          <stop offset="100%" stopColor="#13234a" />
        </linearGradient>
        <linearGradient id="lh-glass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#9fd4ff" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#3f7fd0" stopOpacity="0.8" />
        </linearGradient>
        <radialGradient id="lh-glow" cx="50%" cy="100%" r="60%">
          <stop offset="0%" stopColor="#4aa8ff" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#4aa8ff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="lh-cross-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#8fdcff" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#8fdcff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="lh-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff" stopOpacity="0" />
          <stop offset="22%" stopColor="#fff" stopOpacity="1" />
        </linearGradient>
        <mask id="lh-mask">
          <rect width="900" height="420" fill="url(#lh-fade)" />
        </mask>
      </defs>

      <g mask="url(#lh-mask)">
        <ellipse cx="470" cy="420" rx="520" ry="150" fill="url(#lh-glow)" />

        {/* Data line flowing over the roofs. */}
        <path
          className="login-dataline"
          d="M0 120 C120 70 220 150 340 110 S560 40 680 95 S840 150 900 110"
          fill="none"
          stroke="#6cc6ff"
          strokeOpacity="0.55"
          strokeWidth="1.5"
        />
        <circle cx="340" cy="110" r="3" fill="#bfe8ff" className="login-node" />
        <circle cx="680" cy="95" r="3" fill="#bfe8ff" className="login-node" style={{ animationDelay: "1.4s" }} />

        {/* Rear wing (left). */}
        <rect x="150" y="215" width="210" height="150" fill="url(#lh-wall-dark)" />
        {windows(162, 228, 9, 5, 14, 14, 8, 12, 1)}

        {/* Main tower (centre). */}
        <rect x="330" y="150" width="250" height="215" fill="url(#lh-wall)" />
        <rect x="330" y="150" width="250" height="8" fill="#5b82c0" />
        {windows(346, 172, 10, 7, 14, 16, 8, 10, 2)}
        {/* Glazed atrium with the entrance. */}
        <rect x="415" y="250" width="80" height="115" fill="url(#lh-glass)" />
        <path d="M415 250h80M435 250v115M455 250v115M475 250v115M415 290h80M415 330h80" stroke="#cfeaff" strokeOpacity="0.5" strokeWidth="1" />
        <rect x="400" y="342" width="110" height="10" fill="#5b82c0" />

        {/* The glowing cross on the tower. */}
        <circle cx="455" cy="200" r="34" fill="url(#lh-cross-glow)" className="login-cross-glow" />
        <path d="M447 182h16v10h10v16h-10v10h-16v-10h-10v-16h10z" fill="#e8f7ff" />

        {/* Right wing, stepped. */}
        <rect x="580" y="190" width="200" height="175" fill="url(#lh-wall-dark)" />
        <rect x="580" y="190" width="200" height="6" fill="#4a6fae" />
        {windows(594, 208, 8, 6, 14, 14, 9, 11, 3)}
        <rect x="780" y="250" width="90" height="115" fill="url(#lh-wall-dark)" opacity="0.85" />
        {windows(790, 264, 3, 4, 14, 14, 10, 12, 4)}

        {/* Forecourt and road. */}
        <rect x="0" y="365" width="900" height="55" fill="#0b1a3a" />
        <path d="M0 392 C250 380 650 380 900 392" stroke="#4aa8ff" strokeOpacity="0.35" strokeWidth="2" fill="none" />

        {/* Trees. */}
        {[40, 95, 120, 610, 820, 860].map((x, i) => (
          <g key={x} transform={`translate(${x} ${360 - (i % 2) * 6})`}>
            <rect x="-2" y="0" width="4" height="12" fill="#0d1f3d" />
            <ellipse cx="0" cy="-10" rx={16 - (i % 3) * 2} ry={22 - (i % 3) * 3} fill="#0f2a4f" />
          </g>
        ))}
        {/* Street lights. */}
        {[200, 300, 560, 700].map((x) => (
          <g key={x}>
            <rect x={x} y="340" width="2" height="26" fill="#2b4a7a" />
            <circle cx={x + 1} cy="339" r="2.5" fill="#cdeeff" />
            <circle cx={x + 1} cy="339" r="9" fill="#8fdcff" opacity="0.2" />
          </g>
        ))}
      </g>
    </svg>
  );
}
