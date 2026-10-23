import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { cn } from "../src/lib/utils";
import { ENCOUNTER_STATUS, STATUS_TONE, type EncounterStatus } from "../src/lib/constants";
import { PROMPT_PLACEHOLDER } from "../src/lib/placeholder";
import { TONE_FILL, TONE_SOFT, TONE_TEXT, type StatusTone } from "../src/components/ui/tone";

/**
 * The Wave 1 design system, checked without a browser (.harness/ds/DESIGN-SYSTEM.md,
 * sections 2, 10.2, 10.3, 10.5 and 10.7):
 *
 *  - every token the shared blocks may use is defined in globals.css, and the
 *    released values (#20-#24) are unchanged;
 *  - new UI pairs clear their contrast floor (text 4.5:1, edges 3:1), including
 *    the sign-in field edge (owner decision (d));
 *  - the cascade fixes: the focus ring and the transitions live in the base
 *    layer, so utilities refine them, with a reduced-motion net;
 *  - cn() knows the new size and shadow tokens (tailwind-merge reads unknown
 *    names as colours and would drop a class);
 *  - one status tone map (owner decision (b)), the shared tone maps, a status
 *    icon for every encounter status, Tone still six members;
 *  - the promoted shared set (owner decision (c)): server-compatible, no
 *    `export *`, never importing an area module; no area module imports another
 *    area's private components (the cross-area import rule);
 *  - D-52 A and D-51 A stand (owner decision (a)): no sticky table columns, no
 *    EmptyState heading-level option, no shared italic placeholder.
 *
 * Pure: reads source files and calls pure functions. Nothing is read from or
 * written to the demo. The browser half is tests/design-system.spec.ts.
 */

const REPO = path.join(__dirname, "..");
const SRC = path.join(REPO, "src");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
const CSS = read("src/app/globals.css");

/* ── CSS helpers ─────────────────────────────────────────────────────────── */

/** The @theme block's custom properties, name to raw value. */
function themeTokens(css: string): Map<string, string> {
  const start = css.indexOf("@theme {");
  expect(start, "globals.css has an @theme block").toBeGreaterThanOrEqual(0);
  let depth = 0;
  let end = start;
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = css.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, "");
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim());
  return out;
}

type Rule = { prelude: string; ancestors: string[]; body: string };

/** Every block in the stylesheet with the at-rules around it (comments removed). */
function rules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const stack: { prelude: string; start: number }[] = [];
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      const prelude = text.slice(last, i).split(/[;}]/).pop()!.trim();
      stack.push({ prelude, start: i + 1 });
      last = i + 1;
    } else if (c === "}") {
      const open = stack.pop();
      if (open) {
        out.push({
          prelude: open.prelude,
          ancestors: stack.map((s) => s.prelude),
          body: text.slice(open.start, i),
        });
      }
      last = i + 1;
    } else if (c === ";") {
      last = i + 1;
    }
  }
  return out;
}

const RULES = rules(CSS);
const inBaseLayer = (r: Rule) => r.ancestors.some((a) => a === "@layer base");
const unlayered = (r: Rule) => !r.ancestors.some((a) => a.startsWith("@layer") || a.startsWith("@theme") || a.startsWith("@utility"));

/* ── Colour helpers ──────────────────────────────────────────────────────── */

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(hexRgb(a)), luminance(hexRgb(b))].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** A token's hex value, following var() aliases inside the theme. */
function hexOf(tokens: Map<string, string>, name: string): string {
  let v = tokens.get(name);
  for (let hops = 0; v && v.startsWith("var(") && hops < 5; hops++) v = tokens.get(v.slice(4, -1).trim());
  expect(v, `${name} resolves to a value`).toBeTruthy();
  expect(v!, `${name} is a hex colour`).toMatch(/^#[0-9a-f]{6}$/i);
  return v!;
}

/* ── Source helpers ──────────────────────────────────────────────────────── */

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

const rel = (p: string) => path.relative(REPO, p).split(path.sep).join("/");

/** The shared set promoted or restyled in Wave 1 (src/components/ui). */
const SHARED_SET = [
  "tone.ts",
  "card.tsx",
  "stat.tsx",
  "empty-state.tsx",
  "skeleton.tsx",
  "badge.tsx",
  "segmented-nav.tsx",
  "link-pending.tsx",
  "progress.tsx",
  "panel.tsx",
  "button.tsx",
  "table.tsx",
  "field.tsx",
].map((f) => `src/components/ui/${f}`);

/** The released pages' adapters (DESIGN-SYSTEM 10.4). */
const ADAPTERS = [
  "src/app/(app)/dashboard/_components/ui.tsx",
  "src/app/(app)/dashboard/_components/period-pending.tsx",
  "src/app/(app)/appointments/_components/ui.tsx",
  "src/app/(app)/appointments/_components/toolbar.tsx",
  "src/app/(app)/appointments/_components/summary.tsx",
  "src/app/(app)/doctor/_components/queue-badges.tsx",
  "src/app/(app)/doctor/_components/queue-summary.tsx",
  "src/app/(app)/doctor/_components/queue-table.tsx",
];

/* ── Tokens ──────────────────────────────────────────────────────────────── */

test.describe("tokens", () => {
  const tokens = themeTokens(CSS);

  test("every token on the Wave 1 allowlist is defined in the @theme block (2.11, 10.5.4)", () => {
    const colours = [
      "surface", "surface-2", "surface-3", "canvas", "ink", "ink-2", "ink-3", "line", "line-2",
      "control-border", "control-border-hover", "accent", "accent-hover", "accent-soft", "accent-border", "focus",
      "ok", "ok-soft", "ok-border", "info", "info-soft", "info-border", "warn", "warn-soft", "warn-border",
      "critical", "critical-soft", "critical-border", "critical-hover", "done", "done-soft", "done-border",
      "clean", "clean-soft", "clean-border", "rail", "rail-2", "rail-line", "rail-ink", "rail-ink-2",
      "rail-accent", "rail-pop", "rail-hover", "rail-scroll", "skeleton", "scrim", "tooltip",
      "brand-field", "brand-field-hover",
    ];
    const names = [
      ...colours.map((c) => `--color-${c}`),
      ...["card", "control", "chip"].map((r) => `--radius-${r}`),
      ...["card", "card-hover", "pop", "control", "field", "overlay"].map((s) => `--shadow-${s}`),
      ...["gutter", "gutter-sm", "stack", "section"].map((s) => `--spacing-${s}`),
      ...["page-title", "section-title", "card-title", "kpi", "kpi-sm", "body", "body-sm", "label", "caption", "micro"].map(
        (t) => `--text-${t}`
      ),
      "--ease-emphasized",
    ];
    const missing = names.filter((n) => !tokens.has(n));
    expect(missing, "tokens missing from @theme").toEqual([]);
  });

  test("the utilities the shared blocks use exist", () => {
    expect(CSS).toMatch(/@utility scrollbar-rail\s*\{/);
    for (const cls of [".focus-inset:focus-visible", ".table-scroll", ".tnum", ".microlabel"]) {
      expect(RULES.some((r) => r.prelude.includes(cls)), `${cls} is defined`).toBe(true);
    }
  });

  test("the released values are unchanged (principle 2: add names, never change one)", () => {
    const released: Record<string, string> = {
      "--color-surface": "#ffffff",
      "--color-surface-2": "#f3f5f8",
      "--color-surface-3": "#f7f9fb",
      "--color-ink": "#0f1d2b",
      "--color-ink-2": "#44546a",
      "--color-ink-3": "#5a6a7d",
      "--color-line": "#e3e8ee",
      "--color-line-2": "#cdd5df",
      "--color-control-border": "#8794a5",
      "--color-control-border-hover": "#6b7a8d",
      "--color-accent": "#0f766e",
      "--color-accent-hover": "#115e59",
      "--color-accent-soft": "#ecf7f5",
      "--color-ok": "#15803d",
      "--color-info": "#042e50",
      "--color-warn": "#a45309",
      "--color-critical": "#b42323",
      "--color-done": "#4d4e52",
      "--color-clean": "#0e7490",
      "--color-rail": "#082330",
      "--color-rail-ink-2": "#8fafc0",
      "--color-rail-accent": "#4fd1c5",
      "--color-brand-line": "#e2e7ed",
      "--radius-card": "12px",
      "--radius-control": "8px",
      "--radius-chip": "6px",
      "--spacing-gutter": "20px",
      "--spacing-gutter-sm": "16px",
      "--spacing-stack": "16px",
      "--spacing-section": "28px",
      "--text-page-title": "26px",
      "--text-body": "13.5px",
      "--text-label": "12.5px",
      "--text-micro": "11px",
      "--shadow-card": "0 1px 2px rgb(15 29 43 / 0.04)",
    };
    for (const [name, value] of Object.entries(released)) expect(tokens.get(name), name).toBe(value);
  });

  test("the new names carry the values the spec gives (2.9 A, 10.5.4)", () => {
    expect(tokens.get("--color-canvas")).toBe("var(--color-surface-2)");
    expect(tokens.get("--color-focus")).toBe("var(--color-accent)");
    expect(tokens.get("--color-rail-scroll")).toBe("#527686");
    expect(tokens.get("--color-brand-field")).toBe("#7f8c9d");
    expect(tokens.get("--color-brand-field-hover")).toBe("var(--color-control-border-hover)");
    expect(tokens.get("--text-body-sm")).toBe("13px");
    expect(tokens.get("--text-body-sm--line-height")).toBe("20px");
    expect(tokens.get("--text-caption")).toBe("12px");
    expect(tokens.get("--text-caption--line-height")).toBe("16px");
    expect(tokens.get("--ease-emphasized")).toBe("cubic-bezier(0.22, 1, 0.36, 1)");
    for (const s of ["control", "field", "overlay"]) {
      expect(tokens.get(`--shadow-${s}`), `shadow-${s} is navy-tinted, never black`).toContain("rgb(15 29 43");
    }
  });

  test("contrast: text 4.5:1, control edges and focus 3:1, the sign-in field edge 3:1 (owner decision (d))", () => {
    const hex = (n: string) => hexOf(tokens, `--color-${n}`);
    const white = "#ffffff";
    const passwordBox = "#f8f9fb"; // bg-brand-canvas/60 over white, behind the password fields
    for (const t of ["ink", "ink-2", "ink-3", "accent", "ok", "info", "warn", "critical", "done"]) {
      expect(contrast(hex(t), white), `${t} text on white`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(hex("ink-3"), hex("surface-2")), "ink-3 on the canvas").toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex("control-border"), white), "control edge on white").toBeGreaterThanOrEqual(3);
    expect(contrast(hex("focus"), white), "focus ring on white").toBeGreaterThanOrEqual(3);
    expect(contrast(hex("focus"), hex("surface-2")), "focus ring on the canvas").toBeGreaterThanOrEqual(3);
    expect(contrast(hex("rail-accent"), hex("rail")), "rail focus ring on the rail").toBeGreaterThanOrEqual(3);
    expect(contrast(hex("rail-scroll"), hex("rail")), "rail scrollbar thumb on the rail").toBeGreaterThanOrEqual(3);
    expect(contrast(hex("brand-field"), white), "sign-in field edge on white").toBeGreaterThanOrEqual(3);
    expect(contrast(hex("brand-field"), passwordBox), "sign-in field edge on the password box").toBeGreaterThanOrEqual(3);
    expect(contrast(hex("brand-field"), hex("surface-2")), "sign-in field edge on the canvas").toBeGreaterThanOrEqual(3);
    expect(contrast(hex("brand-field-hover"), white), "sign-in field hover edge").toBeGreaterThanOrEqual(3);
    // The edge it replaces was decorative only: the reason for the change.
    expect(contrast(hex("brand-line"), white)).toBeLessThan(1.5);
  });
});

/* ── Cascade (owner decision (d), 2.9 B and C) ───────────────────────────── */

test.describe("cascade", () => {
  test("the focus ring is in the base layer, with no unlayered *:focus-visible rule left", () => {
    const ring = RULES.filter((r) => r.prelude === ":focus-visible");
    expect(ring, "one global ring").toHaveLength(1);
    expect(inBaseLayer(ring[0]), "the global ring is in @layer base").toBe(true);
    expect(ring[0].body).toMatch(/outline:\s*2px solid var\(--color-focus\)/);
    expect(ring[0].body).toMatch(/outline-offset:\s*1px/);
    expect(RULES.some((r) => r.prelude === "*:focus-visible"), "the old unlayered rule is gone").toBe(false);
  });

  test("the refinements the ring needs stay unlayered: focus-inset, the rail colour, the sign-in ring", () => {
    const find = (sel: string) => RULES.find((r) => r.prelude === sel);
    const inset = find(".focus-inset:focus-visible");
    expect(inset && unlayered(inset), ".focus-inset is unlayered").toBe(true);
    expect(inset!.body).toMatch(/outline-offset:\s*-2px/);
    const rail = find("[data-app-sidebar] *:focus-visible");
    expect(rail && unlayered(rail), "the rail ring colour is unlayered").toBe(true);
    expect(rail!.body).toMatch(/outline-color:\s*var\(--color-rail-accent\)/);
    const login = find(".login-focus:focus-visible");
    expect(login && unlayered(login), "the sign-in ring is unlayered").toBe(true);
    // The whole outline, not only its colour: the sign-in fields carry focus:outline-none.
    expect(login!.body).toMatch(/outline:\s*2px solid var\(--color-brand-accent\)/);
  });

  test("the 150ms transition is a zero-specificity base rule, so transition utilities win", () => {
    const t = RULES.find((r) => r.prelude.startsWith(":where(") && /transition-duration:\s*150ms/.test(r.body));
    expect(t, "the base transition rule").toBeTruthy();
    expect(inBaseLayer(t!), "it is in @layer base").toBe(true);
    expect(t!.ancestors).toContain("@media (prefers-reduced-motion: no-preference)");
    const shorthand = RULES.filter((r) => unlayered(r) && /(^|[\s;])transition\s*:/.test(r.body) && /\b(a|button|input)\b/.test(r.prelude));
    expect(shorthand.map((r) => r.prelude), "no unlayered transition shorthand on a, button, input").toEqual([]);
  });

  test("reduced motion: an unlayered safety net neutralises any unguarded transition or animation", () => {
    const net = RULES.find(
      (r) => r.ancestors.includes("@media (prefers-reduced-motion: reduce)") && r.prelude.includes("*") && unlayered(r)
    );
    expect(net, "the reduced-motion net").toBeTruthy();
    expect(net!.body).toMatch(/transition-duration:\s*0\.01ms !important/);
    expect(net!.body).toMatch(/animation-duration:\s*0\.01ms !important/);
  });

  test("no scroll-padding-top on html (2.8)", () => {
    expect(RULES.some((r) => r.prelude === "html" && /scroll-padding-top/.test(r.body))).toBe(false);
  });
});

/* ── cn() and the token names (2.10) ─────────────────────────────────────── */

test.describe("cn() knows the tokens", () => {
  test("new sizes are font sizes, not colours", () => {
    expect(cn("text-caption", "text-ink")).toBe("text-caption text-ink");
    expect(cn("text-body-sm", "text-white")).toBe("text-body-sm text-white");
    expect(cn("text-label", "text-accent")).toBe("text-label text-accent");
    expect(cn("text-body", "text-[11px]")).toBe("text-[11px]");
    expect(cn("text-body-sm", "text-[12.5px]")).toBe("text-[12.5px]");
    expect(cn("text-caption", "text-micro")).toBe("text-micro");
  });

  test("new shadows merge with the old ones", () => {
    expect(cn("shadow-card", "shadow-overlay")).toBe("shadow-overlay");
    expect(cn("shadow-control", "shadow-none")).toBe("shadow-none");
    expect(cn("shadow-field", "shadow-card")).toBe("shadow-card");
  });

  test("radius and spacing tokens still merge", () => {
    expect(cn("rounded-control", "rounded-[6px]")).toBe("rounded-[6px]");
    expect(cn("px-gutter", "px-[12px]")).toBe("px-[12px]");
  });

  test("the field control keeps one focus indicator through cn(), and call-site overrides still win", () => {
    const field = read("src/components/ui/field.tsx");
    const control = field.match(/const control =\s*"([^"]+)"/)?.[1] ?? "";
    expect(control, "field.tsx control classes").not.toBe("");
    const merged = cn(control).split(" ");
    for (const c of ["focus:border-accent", "focus:inset-ring-1", "focus:inset-ring-accent", "focus:ring-[3px]", "focus:outline-hidden"]) {
      expect(merged, `${c} survives cn()`).toContain(c);
    }
    expect(merged).toContain("placeholder:text-ink-3");
    expect(merged.some((c) => c.includes("italic")), "D-51 A: the shared placeholder stays upright").toBe(false);
    // Compact and tinted call sites (billing, visit closure, default-textarea).
    const compact = cn(control, "h-[30px] text-[12.5px]").split(" ");
    expect(compact).toContain("h-[30px]");
    expect(compact).not.toContain("h-[36px]");
    expect(compact).toContain("text-[12.5px]");
    expect(compact).not.toContain("text-body");
    expect(cn(control, "bg-warn-soft").split(" ")).not.toContain("bg-surface");
    // A prompt keeps its italic (ui-safety-cues reads the literal class).
    expect(cn(control, PROMPT_PLACEHOLDER).split(" ")).toContain("placeholder:italic");
  });

  test("a Panel's tone border replaces the hairline", () => {
    expect(cn("overflow-clip rounded-card border border-line bg-surface shadow-card", "border-warn-border")).toBe(
      "overflow-clip rounded-card border bg-surface shadow-card border-warn-border"
    );
  });
});

/* ── Status (owner decision (b)) and tones ───────────────────────────────── */

test.describe("one status map", () => {
  test("STATUS_TONE is the OPD Queue's map (DESIGN-SYSTEM 10.2)", () => {
    expect(STATUS_TONE).toEqual({
      waiting: "neutral",
      vitals_done: "ok",
      in_consultation: "info",
      consulted: "done",
      admission_advised: "warn",
      admitted: "done",
      discharged: "done",
      billed: "done",
      entered_in_error: "neutral",
      left_unseen: "neutral",
    });
  });

  test("every encounter status has a word and a tone", () => {
    for (const s of Object.keys(ENCOUNTER_STATUS) as EncounterStatus[]) {
      expect(ENCOUNTER_STATUS[s], `${s} has a word`).toBeTruthy();
      expect(STATUS_TONE[s], `${s} has a tone`).toBeTruthy();
    }
  });

  test("the shared tone maps cover the seven tones", () => {
    const seven: StatusTone[] = ["neutral", "info", "ok", "warn", "critical", "done", "clean"];
    for (const map of [TONE_TEXT, TONE_SOFT, TONE_FILL]) expect(Object.keys(map).sort()).toEqual([...seven].sort());
    for (const t of seven) {
      expect(TONE_SOFT[t], `${t} soft carries a border, a ground and a text colour`).toMatch(/^border-\S+ bg-\S+ text-\S+$/);
      expect(TONE_FILL[t]).toMatch(/^bg-/);
      expect(TONE_TEXT[t]).toMatch(/^text-/);
    }
    // The accent is never a status.
    for (const map of [TONE_TEXT, TONE_SOFT, TONE_FILL]) expect(Object.values(map).join(" ")).not.toContain("accent");
  });

  test("every encounter status has an icon in StatusBadge, so a status never reads by colour alone", () => {
    const badge = read("src/components/ui/badge.tsx");
    const block = badge.match(/ENCOUNTER_STATUS_ICON: Record<EncounterStatus, LucideIcon> = \{([\s\S]*?)\};/)?.[1] ?? "";
    expect(block, "ENCOUNTER_STATUS_ICON in badge.tsx").not.toBe("");
    const keys = [...block.matchAll(/^\s*(\w+):\s*\w+,?\s*$/gm)].map((m) => m[1]).sort();
    expect(keys).toEqual(Object.keys(ENCOUNTER_STATUS).sort());
    // The word always shows: StatusBadge renders ENCOUNTER_STATUS's word (or the raw value).
    expect(badge).toMatch(/\{ENCOUNTER_STATUS\[key\] \?\? status\}/);
    // Icon and dot are decorative.
    expect(badge).toMatch(/<span aria-hidden className="flex shrink-0 \[&_svg\]:h-\[12px\] \[&_svg\]:w-\[12px\]">/);
    expect(badge).toMatch(/dot && <span aria-hidden className=/);
  });

  test("Tone keeps its six members (12 files import it)", () => {
    const badge = read("src/components/ui/badge.tsx");
    const union = badge.match(/export type Tone = ([^;]+);/)?.[1] ?? "";
    const members = [...union.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
    expect(members).toEqual(["critical", "done", "info", "neutral", "ok", "warn"]);
  });
});

/* ── The promoted shared set (owner decision (c)) ────────────────────────── */

test.describe("the shared set", () => {
  test("server-compatible: no \"use client\" except the pending indicator", () => {
    for (const f of SHARED_SET) {
      const client = /^\s*["']use client["']/.test(read(f));
      expect(client, `${f} ${f.endsWith("link-pending.tsx") ? "is" : "is not"} a client module`).toBe(
        f.endsWith("link-pending.tsx")
      );
    }
  });

  test("shared code never imports an area module", () => {
    for (const f of sourceFiles(path.join(SRC, "components", "ui"))) {
      const text = fs.readFileSync(f, "utf8");
      expect(text, `${rel(f)} imports from src/app`).not.toMatch(/from\s+["'](@\/app\/|\.\.\/\.\.\/app\/|\.\.\/app\/)/);
    }
  });

  test("named re-exports only: no `export *` in the shared set or the adapters", () => {
    for (const f of [...SHARED_SET, ...ADAPTERS]) expect(read(f), f).not.toMatch(/^\s*export \*/m);
  });

  test("the cross-area import rule: no area reaches into another area's private components", () => {
    const offenders: string[] = [];
    for (const f of sourceFiles(SRC)) {
      const r = rel(f);
      const text = fs.readFileSync(f, "utf8");
      if (text.includes("dashboard/_components") && !r.startsWith("src/app/(app)/dashboard/")) offenders.push(r);
      if (text.includes("appointments/_components") && !r.startsWith("src/app/(app)/appointments/")) offenders.push(r);
    }
    expect(offenders).toEqual([]);
  });

  test("the released pages' adapters import their look from src/components/ui", () => {
    const dash = read("src/app/(app)/dashboard/_components/ui.tsx");
    for (const from of ["tone", "card", "stat", "badge", "progress", "segmented-nav", "skeleton"]) {
      expect(dash, `dashboard ui re-exports ${from}`).toContain(`from "@/components/ui/${from}"`);
    }
    expect(read("src/app/(app)/dashboard/_components/period-pending.tsx")).toContain(
      'import { BusyRegion, useBusyReport } from "@/components/ui/link-pending";'
    );
    expect(read("src/app/(app)/doctor/_components/queue-badges.tsx")).not.toMatch(/STATUS_LOOK/);
  });

  test("owner decision (a): no sticky columns, no EmptyState heading level, no shared italic placeholder", () => {
    expect(read("src/components/ui/table.tsx")).not.toMatch(/sticky/);
    expect(read("src/components/ui/table.tsx")).not.toMatch(/group\/row/);
    for (const f of ["src/components/ui/empty-state.tsx", "src/components/ui/panel.tsx"]) {
      expect(read(f), f).not.toMatch(/titleAs|headingLevel/);
    }
    expect(read("src/components/ui/field.tsx")).not.toMatch(/placeholder:italic/);
  });

  test("no em dash in the shared set, the adapters or the shell", () => {
    const files = [
      ...SHARED_SET,
      ...ADAPTERS,
      "src/components/shell-frame.tsx",
      "src/components/sidebar-nav.tsx",
      "src/components/command-palette.tsx",
    ];
    for (const f of files) expect(read(f).includes("—"), `${f} contains an em dash`).toBe(false);
  });
});

/* ── The shell (D-38, the hidden-scrollbar finding, reduced motion) ──────── */

test.describe("the shell", () => {
  test("no saved rail choice means auto: the cookie is read as three states", () => {
    const shell = read("src/components/app-shell.tsx");
    expect(shell).toMatch(/pref === "1" \? true : pref === "0" \? false : null/);
    expect(read("src/components/shell-frame.tsx")).toMatch(/initialCollapsed: boolean \| null;/);
  });

  test("the rail scrolls with a visible thin scrollbar, never a hidden one", () => {
    const frame = read("src/components/shell-frame.tsx");
    expect(frame).toContain("scrollbar-rail");
    expect(frame).not.toContain("scrollbar-none");
    expect(read("src/components/sidebar-nav.tsx")).not.toContain("scrollbar-none");
  });

  test("the rail width and the content padding transitions are guarded for reduced motion", () => {
    const frame = read("src/components/shell-frame.tsx");
    for (const m of frame.matchAll(/transition-\[(width|padding)\][^"]*"/g)) {
      expect(m[0], `${m[1]} transition`).toContain("motion-reduce:transition-none");
    }
    expect([...frame.matchAll(/transition-\[(width|padding)\]/g)]).toHaveLength(2);
  });

  test("the Workspace card is gone and the rail keeps its hooks", () => {
    const frame = read("src/components/shell-frame.tsx");
    expect(frame).not.toMatch(/function Workspace\b/);
    for (const hook of ['id="app-sidebar"', "data-app-sidebar", 'aria-label="Primary"', "data-rail={mode}", 'aria-controls="app-sidebar"']) {
      expect(frame, hook).toContain(hook);
    }
  });
});
