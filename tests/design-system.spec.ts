import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { NAV_BY_ROLE, navFor } from "../src/lib/access";
import { ENCOUNTER_STATUS, STATUS_TONE, type EncounterStatus } from "../src/lib/constants";
import { SIDEBAR_COOKIE } from "../src/lib/shell";
import { signInAs } from "./support/journey";
import { LOGIN_HEADING, pageShown } from "./support/ui";

/**
 * The Wave 1 design system in the browser (.harness/ds/DESIGN-SYSTEM.md, sections 2-4 and 10).
 * Presentation only: this locks what the shared blocks and the shell must look and behave like
 * now, without restating any screen's content.
 *
 *  1. Tokens reach the screens: PageHeader, Panel, Button variants, the Table header, the
 *     status badges (one tone map, an icon and the word), the canvas.
 *  2. Focus: one 2px teal ring on buttons and links that follows their corners; a field shows
 *     one indicator (teal edge and halo, no outline), and still an outline in forced colours;
 *     the rail's ring is its light teal.
 *  3. The sign-in fields' edges clear 3:1 (owner decision (d)).
 *  4. The rail (D-38): icons from 1024 to 1279px and labels from 1280px when nothing is saved;
 *     a saved choice wins at every width; Expand and Collapse work from the keyboard and are
 *     remembered; the destinations and their names are the same in every mode; a thin visible
 *     scrollbar, never a hidden one; tooltips on keyboard focus in icon mode; the Workspace
 *     card is gone and the hospital is named in the brand row; reduced motion stops the slide.
 *  5. The segmented controls keep one current link (Schedule view, Period).
 *  6. No page-level horizontal scroll on ten representative screens at 390, 1024 and 1440px.
 *
 * Reads only: nothing is written to the demo (sign-in and the rail cookie aside). Status
 * badges are read from whatever visits today's queues hold; with none on any queue that
 * check is skipped, not failed. The pure half is tests/design-tokens-rules.spec.ts.
 */

/* ── Expected computed values (globals.css @theme) ───────────────────────── */

const INK = "rgb(15, 29, 43)";
const INK_3 = "rgb(90, 106, 125)";
const ACCENT = "rgb(15, 118, 110)";
const WHITE = "rgb(255, 255, 255)";
const CANVAS = "rgb(243, 245, 248)";
const SURFACE_3 = "rgb(247, 249, 251)";
const LINE = "rgb(227, 232, 238)";
const CONTROL_BORDER = "rgb(135, 148, 165)";
const RAIL_ACCENT = "rgb(79, 209, 197)";
const BRAND_FIELD = "rgb(127, 140, 157)";

/** A status tone's text colour (Badge: text-<tone>). */
const TONE_RGB: Record<string, string> = {
  neutral: "rgb(68, 84, 106)",
  info: "rgb(4, 46, 80)",
  ok: "rgb(21, 128, 61)",
  warn: "rgb(164, 83, 9)",
  critical: "rgb(180, 35, 35)",
  done: "rgb(77, 78, 82)",
};

const RAIL_OPEN = 280;
const RAIL_ICONS = 76;

/* ── Helpers ─────────────────────────────────────────────────────────────── */

function rgbOf(css: string): [number, number, number] {
  const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  expect(m, `a colour: ${css}`).toBeTruthy();
  return [Number(m![1]), Number(m![2]), Number(m![3])];
}

function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = rgbOf(c).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

type Style = Record<string, string>;

/** Computed style properties of the first element a locator matches. */
async function style(el: Locator, props: string[]): Promise<Style> {
  return el.evaluate((node, names) => {
    const cs = getComputedStyle(node as Element);
    const out: Record<string, string> = {};
    for (const n of names) out[n] = cs.getPropertyValue(n);
    return out;
  }, props);
}

/**
 * Focus an element the way a keyboard user would see it (keyboard modality, so :focus-visible applies),
 * then let its focus transitions finish: the base 150ms transition fades the edge and halo in, and a
 * read taken mid-fade sees an in-between colour.
 */
async function keyboardFocus(page: Page, el: Locator): Promise<void> {
  await page.keyboard.press("Tab");
  await el.focus();
  await expect.poll(() => el.evaluate((n) => n === document.activeElement && (n as Element).matches(":focus-visible"))).toBe(true);
  await el.evaluate((n) =>
    Promise.all(
      (n as Element)
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => undefined))
    )
  );
}

const rail = (page: Page) => page.locator("#app-sidebar");

async function railWidth(page: Page): Promise<number> {
  const box = await rail(page).boundingBox();
  expect(box, "the desktop rail is shown").toBeTruthy();
  return Math.round(box!.width);
}

async function saveRailChoice(context: BrowserContext, page: Page, value: "0" | "1" | null): Promise<void> {
  await context.clearCookies({ name: SIDEBAR_COOKIE });
  if (value !== null) await context.addCookies([{ name: SIDEBAR_COOKIE, value, url: new URL(page.url()).origin }]);
}

/** Today's status badges in the main content: the pill whose first child is the (decorative) icon. */
async function statusBadges(page: Page) {
  return page.evaluate((words: string[]) => {
    const out: { word: string; color: string; svgs: number; iconHidden: boolean; radius: string; size: string; weight: string }[] = [];
    for (const s of document.querySelectorAll<HTMLElement>("#main-content span")) {
      const word = s.textContent?.trim() ?? "";
      const first = s.firstElementChild;
      if (!words.includes(word) || !first || first.tagName !== "SPAN" || !first.querySelector("svg")) continue;
      const cs = getComputedStyle(s);
      out.push({
        word,
        color: cs.color,
        svgs: s.querySelectorAll("svg").length,
        iconHidden: first.getAttribute("aria-hidden") === "true",
        radius: cs.borderTopLeftRadius,
        size: cs.fontSize,
        weight: cs.fontWeight,
      });
    }
    return out;
  }, Object.values(ENCOUNTER_STATUS));
}

const STATUS_BY_WORD = new Map(
  (Object.entries(ENCOUNTER_STATUS) as [EncounterStatus, string][]).map(([key, word]) => [word, key])
);

/* ── 1. Tokens reach the screens ─────────────────────────────────────────── */

test.describe("tokens on the screens", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("PageHeader, Panel, the canvas and a primary button on the OPD Queue", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/opd");
    await pageShown(page);

    expect(await style(page.locator("body"), ["background-color"])).toEqual({ "background-color": CANVAS });

    const h1 = page.getByRole("heading", { level: 1, name: "OPD Queue" });
    expect(await style(h1, ["color", "font-size", "line-height", "font-weight"])).toEqual({
      color: INK,
      "font-size": "26px",
      "line-height": "32px",
      "font-weight": "600",
    });

    const panel = page.locator("#main-content section").filter({ has: page.getByRole("heading", { level: 2 }) }).first();
    const p = await style(panel, ["background-color", "border-top-left-radius", "border-top-color", "box-shadow"]);
    expect(p["background-color"]).toBe(WHITE);
    expect(p["border-top-left-radius"]).toBe("12px");
    expect(p["border-top-color"], "a hairline edge").toBe(LINE);
    expect(p["box-shadow"], "a soft navy shadow").toContain("rgba(15, 29, 43");

    const primary = page.locator("#main-content").getByRole("link", { name: "Register Patient" }).first();
    const b = await style(primary, ["background-color", "color", "border-top-left-radius", "font-size", "height", "box-shadow"]);
    expect(b["background-color"]).toBe(ACCENT);
    expect(b.color).toBe(WHITE);
    expect(b["border-top-left-radius"]).toBe("8px");
    expect(b["font-size"]).toBe("13px");
    expect(b.height).toBe("36px");
    expect(b["box-shadow"], "shadow-control: a drop and a faint top highlight").toContain("inset");

    // The header is untouched: one breadcrumb navigation.
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
  });

  // The Calendar replaced the appointment book (feedback Step 2, 17 Nov 2026; /appointments redirects there): its
  // toolbar carries the same pieces, a secondary button (Show Calendar), the shared field (the Doctor picker) and a
  // segmented view switch (Day and Week).
  test("a secondary button and the shared field on the Calendar; the Calendar view keeps one current link", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/calendar");
    await pageShown(page);

    const go = page.locator("#main-content").getByRole("button", { name: "Show Calendar", exact: true });
    const s = await style(go, ["background-color", "color", "border-top-color", "border-top-left-radius", "font-size", "height"]);
    expect(s).toEqual({
      "background-color": WHITE,
      color: INK,
      "border-top-color": CONTROL_BORDER,
      "border-top-left-radius": "8px",
      "font-size": "13px",
      height: "36px",
    });

    const field = page.getByLabel("Doctor", { exact: true });
    const f = await style(field, ["border-top-color", "border-top-left-radius", "background-color", "height"]);
    expect(f["border-top-color"], "a 3:1 control edge at rest").toBe(CONTROL_BORDER);
    expect(f["border-top-left-radius"]).toBe("8px");
    expect(f["background-color"]).toBe(WHITE);

    const views = page.getByRole("navigation", { name: "Calendar view" });
    await expect(views.getByRole("link")).toHaveCount(2);
    await expect(views.locator('a[aria-current="page"]')).toHaveCount(1);
  });

  test("the Table header on the patient register", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients");
    await pageShown(page);
    const th = page.locator("#main-content table thead th").first();
    test.skip((await th.count()) === 0, "no patient table in the current demo data");
    const t = await style(th, ["font-size", "font-weight", "text-transform", "color", "letter-spacing"]);
    expect(t).toEqual({
      "font-size": "11px",
      "font-weight": "600",
      "text-transform": "uppercase",
      color: INK_3,
      "letter-spacing": "0.66px",
    });
    const height = (await th.boundingBox())!.height;
    expect(height, "a 40px header row").toBeGreaterThanOrEqual(39);
    expect(height, "a 40px header row").toBeLessThanOrEqual(42);
    expect(await style(page.locator("#main-content table thead").first(), ["background-color"])).toEqual({
      "background-color": SURFACE_3,
    });
  });

  test("status badges: one tone map, the word always, one decorative icon", async ({ page }) => {
    const seen: Awaited<ReturnType<typeof statusBadges>> = [];
    for (const [role, path] of [
      ["front_desk", "/opd"],
      ["nurse", "/nurse"],
      ["doctor", "/doctor"],
    ] as const) {
      await signInAs(page, role);
      await page.goto(path);
      await pageShown(page);
      seen.push(...(await statusBadges(page)));
    }
    test.skip(seen.length === 0, "no visit on any queue today, so no status badge to read");
    for (const b of seen) {
      const key = STATUS_BY_WORD.get(b.word)!;
      expect(b.color, `${b.word}: the ${STATUS_TONE[key]} tone (STATUS_TONE)`).toBe(TONE_RGB[STATUS_TONE[key]]);
      expect(b.svgs, `${b.word}: exactly one svg, the status icon`).toBe(1);
      expect(b.iconHidden, `${b.word}: the icon is decorative`).toBe(true);
      expect(b.radius).toBe("6px");
      expect(b.size).toBe("11px");
      expect(b.weight).toBe("600");
    }
  });
});

/* ── 2. Focus ────────────────────────────────────────────────────────────── */

test.describe("focus", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("buttons and links: a 2px teal ring that follows their own 8px corners", async ({ page }) => {
    await signInAs(page, "front_desk");
    // The Calendar's Show Calendar (the appointment book's Go button went with it, feedback Step 2).
    await page.goto("/calendar");
    await pageShown(page);
    const go = page.locator("#main-content").getByRole("button", { name: "Show Calendar", exact: true });
    await keyboardFocus(page, go);
    expect(await style(go, ["outline-style", "outline-width", "outline-color", "outline-offset", "border-top-left-radius"])).toEqual({
      "outline-style": "solid",
      "outline-width": "2px",
      "outline-color": ACCENT,
      "outline-offset": "1px",
      "border-top-left-radius": "8px",
    });

    await page.goto("/opd");
    await pageShown(page);
    const link = page.locator("#main-content").getByRole("link", { name: "Register Patient" }).first();
    await keyboardFocus(page, link);
    const l = await style(link, ["outline-style", "outline-width", "outline-color", "border-top-left-radius"]);
    expect(l).toEqual({ "outline-style": "solid", "outline-width": "2px", "outline-color": ACCENT, "border-top-left-radius": "8px" });
  });

  test("a field shows one indicator: teal edge and halo, no outline; forced colours still get an outline", async ({ page }) => {
    await signInAs(page, "front_desk");
    // The Calendar's Doctor picker, the shared field (the appointment book's date field went with it, feedback Step 2).
    await page.goto("/calendar");
    await pageShown(page);
    const field = page.getByLabel("Doctor", { exact: true });
    await keyboardFocus(page, field);
    const f = await style(field, ["outline-style", "border-top-color", "box-shadow"]);
    expect(f["outline-style"], "no second indicator").toBe("none");
    expect(f["border-top-color"]).toBe(ACCENT);
    expect(f["box-shadow"], "the 1px inner teal edge").toMatch(/rgb\(15, 118, 110\) 0px 0px 0px 1px inset/);
    // The halo's colour is a color-mix (accent at 20%), serialised differently by engines: read its 3px spread.
    expect(f["box-shadow"], "the soft 3px halo").toMatch(/ 0px 0px 0px 3px(,|$)/);

    await page.emulateMedia({ forcedColors: "active" });
    expect((await style(field, ["outline-style"]))["outline-style"], "forced colours: a visible outline").not.toBe("none");
    await page.emulateMedia({ forcedColors: "none" });
  });

  test("the patient register search: one indicator, and still an outline in forced colours", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients");
    await pageShown(page);
    const search = page.getByRole("searchbox", { name: "Search the patient register" });
    await keyboardFocus(page, search);
    const f = await style(search, ["outline-style", "border-top-color"]);
    expect(f["outline-style"], "no second indicator").toBe("none");
    expect(f["border-top-color"]).toBe(ACCENT);

    // Forced colours drop the box-shadows: the outline is what shows focus there.
    await page.emulateMedia({ forcedColors: "active" });
    expect((await style(search, ["outline-style"]))["outline-style"], "forced colours: a visible outline").not.toBe("none");
    await page.emulateMedia({ forcedColors: "none" });
  });

  test("the rail's ring is its light teal", async ({ page }) => {
    await signInAs(page, "admin");
    await page.goto("/dashboard");
    await pageShown(page);
    const link = rail(page).getByRole("navigation").getByRole("link").first();
    await keyboardFocus(page, link);
    const r = await style(link, ["outline-style", "outline-width", "outline-color"]);
    expect(r).toEqual({ "outline-style": "solid", "outline-width": "2px", "outline-color": RAIL_ACCENT });
  });
});

/* ── 3. Sign-in field edges (owner decision (d)) ─────────────────────────── */

test.describe("sign-in fields", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the search, username and password edges clear 3:1, and the search keeps its brand ring", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: LOGIN_HEADING })).toBeVisible();
    // The role chips replaced the user search (login redesign); the first chip carries the brand ring.
    const search = page.locator("[data-role-chip]").first();

    for (const name of ["username", "password"]) {
      const input = page.locator(`input[name="${name}"]`).first();
      await expect(input).toHaveCount(1);
      const c = (await style(input, ["border-top-color"]))["border-top-color"];
      expect(c, `${name} edge`).toBe(BRAND_FIELD);
      expect(contrast(c, WHITE), `${name} edge on white`).toBeGreaterThanOrEqual(3);
      expect(contrast(c, "rgb(248, 249, 251)"), `${name} edge on the password box`).toBeGreaterThanOrEqual(3);
    }

    await keyboardFocus(page, search);
    const ring = await style(search, ["outline-style", "outline-width", "outline-color", "outline-offset"]);
    expect(ring).toEqual({ "outline-style": "solid", "outline-width": "2px", "outline-color": ACCENT, "outline-offset": "2px" });
  });
});

/* ── 4. The rail (D-38) ──────────────────────────────────────────────────── */

test.describe("the rail", () => {
  test.beforeEach(async ({ page }) => {
    // The slide is instant under reduced motion, so widths are read without waiting on it.
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  const WIDTHS = [1024, 1180, 1279, 1280, 1440] as const;

  for (const [saved, mode] of [
    [null, "auto"],
    ["0", "expanded"],
    ["1", "collapsed"],
  ] as const) {
    test(`saved choice ${saved ?? "none"}: ${mode} rail at ${WIDTHS.join(", ")}px`, async ({ page, context }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await signInAs(page, "admin");
      await saveRailChoice(context, page, saved);
      for (const w of WIDTHS) {
        await page.setViewportSize({ width: w, height: 800 });
        await page.goto("/dashboard");
        await pageShown(page);
        await expect(rail(page)).toHaveAttribute("data-rail", mode);
        const expected = mode === "expanded" ? RAIL_OPEN : mode === "collapsed" ? RAIL_ICONS : w < 1280 ? RAIL_ICONS : RAIL_OPEN;
        await expect.poll(() => railWidth(page), `rail width at ${w}px`).toBe(expected);
        // The content column makes room for the rail: nothing sits under it.
        const main = (await page.locator("#main-content").boundingBox())!;
        expect(main.x, `content clear of the rail at ${w}px`).toBeGreaterThanOrEqual(expected - 1);
      }
    });
  }

  test("Expand and Collapse work from the keyboard, keep focus and are remembered", async ({ page, context }) => {
    await page.setViewportSize({ width: 1180, height: 800 });
    await signInAs(page, "admin");
    await saveRailChoice(context, page, null);
    await page.goto("/dashboard");
    await pageShown(page);
    await expect(rail(page)).toHaveAttribute("data-rail", "auto");
    expect(await railWidth(page)).toBe(RAIL_ICONS);

    const expand = rail(page).getByRole("button", { name: "Expand sidebar" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(expand).toHaveAttribute("aria-controls", "app-sidebar");
    await keyboardFocus(page, expand);
    await page.keyboard.press("Enter");
    await expect(rail(page)).toHaveAttribute("data-rail", "expanded");
    await expect.poll(() => railWidth(page)).toBe(RAIL_OPEN);
    const collapse = rail(page).getByRole("button", { name: "Collapse sidebar" });
    await expect(collapse).toBeFocused();
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    expect((await context.cookies()).find((c) => c.name === SIDEBAR_COOKIE)?.value).toBe("0");

    await page.keyboard.press("Enter");
    await expect(rail(page)).toHaveAttribute("data-rail", "collapsed");
    await expect.poll(() => railWidth(page)).toBe(RAIL_ICONS);
    await expect(rail(page).getByRole("button", { name: "Expand sidebar" })).toBeFocused();
    expect((await context.cookies()).find((c) => c.name === SIDEBAR_COOKIE)?.value).toBe("1");

    // Remembered: icons even where auto would show labels.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await pageShown(page);
    await expect(rail(page)).toHaveAttribute("data-rail", "collapsed");
    expect(await railWidth(page)).toBe(RAIL_ICONS);
  });

  test("the same destinations, with the same names, in every mode", async ({ page, context }) => {
    // The administrator's menu is navFor: their role's entries (every module's screen among them), then the
    // self-service screens every login has, My Leave and My Requests (feedback Step 5d and 5e, SELF_SERVICE_NAV).
    const expected = navFor("admin").map((i) => [i.href, i.label]).sort();
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInAs(page, "admin");
    for (const [saved, w] of [
      [null, 1180],
      [null, 1440],
      ["1", 1440],
      ["0", 1024],
    ] as const) {
      await saveRailChoice(context, page, saved);
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto("/dashboard");
      await pageShown(page);
      const nav = rail(page).getByRole("navigation", { name: /navigation$/ });
      const links = await nav.getByRole("link").evaluateAll((els) =>
        els.map((a) => [a.getAttribute("href") ?? "", (a.getAttribute("aria-label") ?? a.textContent ?? "").trim()])
      );
      expect(links.sort(), `rail ${saved ?? "auto"} at ${w}px`).toEqual(expected);
      for (const [, label] of expected) {
        await expect(nav.getByRole("link", { name: label, exact: true }), `${label} is named at ${w}px`).toHaveCount(1);
      }
    }
  });

  test("a thin, visible scrollbar on the rail; nothing hidden sideways", async ({ page, context }) => {
    await page.setViewportSize({ width: 1180, height: 560 });
    await signInAs(page, "admin");
    await saveRailChoice(context, page, null);
    await page.goto("/dashboard");
    await pageShown(page);
    const scroller = rail(page).getByRole("navigation").locator("xpath=..");
    const s = await style(scroller, ["scrollbar-width", "overflow-y", "overflow-x"]);
    expect(s).toEqual({ "scrollbar-width": "thin", "overflow-y": "auto", "overflow-x": "hidden" });
    const fit = await scroller.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, sh: el.scrollHeight, ch: el.clientHeight }));
    expect(fit.sw, "no content hidden sideways in the icon rail").toBeLessThanOrEqual(fit.cw);
    const hidden = await rail(page).evaluate((aside) =>
      [aside, ...aside.querySelectorAll("*")].filter((el) => getComputedStyle(el).getPropertyValue("scrollbar-width") === "none")
        .length
    );
    expect(hidden, "no hidden scrollbar anywhere in the rail").toBe(0);
    // The administrator's 18 destinations overflow a 560px window: the last one is reachable.
    const last = rail(page).getByRole("navigation").getByRole("link").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
  });

  test("icon mode: the group dividers sit on the icons' centre line, with or without a scrollbar", async ({ page, context }) => {
    await page.setViewportSize({ width: 1180, height: 768 });
    await signInAs(page, "admin");
    for (const saved of [null, "1"] as const) {
      await saveRailChoice(context, page, saved);
      await page.goto("/dashboard");
      await pageShown(page);
      const nav = rail(page).getByRole("navigation", { name: /navigation$/ });
      // Headless Chromium draws no scrollbar, so a 12px right padding on the scroller stands in for a
      // classic one: it narrows the groups the same way.
      for (const gutter of [0, 12]) {
        const offsets = await nav.evaluate((el, px) => {
          (el.parentElement as HTMLElement).style.paddingRight = `${px}px`;
          const centre = (n: Element) => {
            const r = n.getBoundingClientRect();
            return r.left + r.width / 2;
          };
          const out: number[] = [];
          for (const group of Array.from(el.children)) {
            const divider = group.querySelector(":scope > div[aria-hidden]");
            const item = group.querySelector("a");
            if (divider && item) out.push(Math.abs(centre(divider) - centre(item)));
          }
          (el.parentElement as HTMLElement).style.paddingRight = "";
          return out;
        }, gutter);
        expect(offsets.length, "the administrator's menu has dividers between its groups").toBeGreaterThan(0);
        for (const d of offsets) expect(d, `rail ${saved ?? "auto"}, ${gutter}px gutter: divider off the icon centre`).toBeLessThanOrEqual(0.5);
      }
    }
  });

  test("icon mode: a tooltip names the control on keyboard focus", async ({ page, context }) => {
    await page.setViewportSize({ width: 1180, height: 800 });
    await signInAs(page, "admin");
    await saveRailChoice(context, page, null);
    await page.goto("/dashboard");
    await pageShown(page);
    const link = rail(page).getByRole("navigation").getByRole("link").nth(1);
    const label = NAV_BY_ROLE.admin[1].label;
    await keyboardFocus(page, link);
    await expect(page.getByRole("tooltip")).toHaveText(label);
  });

  test("the hospital in the brand row, no Workspace card, the rail is not a <header>", async ({ page, context }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInAs(page, "admin");
    await saveRailChoice(context, page, null);
    await page.goto("/dashboard");
    await pageShown(page);
    const home = rail(page).getByRole("link", { name: "RF Health home" });
    await expect(home).toContainText("RF HEALTH");
    const hospital = home.locator("[title]");
    await expect(hospital).toHaveCount(1);
    const name = (await hospital.innerText()).trim();
    expect(name, "the hospital's name").not.toBe("");
    // Assistive technology hears the hospital in every mode: the visible name describes the
    // link, hidden below xl in auto, and a screen-reader-only copy does when collapsed.
    await expect(home).toHaveAccessibleDescription(name);
    for (const [saved, w] of [
      [null, 1180],
      ["1", 1440],
    ] as const) {
      await saveRailChoice(context, page, saved);
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto("/dashboard");
      await pageShown(page);
      await expect(rail(page)).toHaveAttribute("data-rail", saved === "1" ? "collapsed" : "auto");
      await expect(home, `rail ${saved ?? "auto"} at ${w}px`).toHaveAccessibleDescription(name);
    }
    await expect(rail(page).getByRole("button", { name: /workspace/i })).toHaveCount(0);
    await expect(rail(page).locator("header")).toHaveCount(0);
    // The app header stays the first <header> in the document. React writes the bare
    // data-app-header as "true", so this checks that the attribute is present, not its value.
    await expect(page.locator("header").first()).toHaveAttribute("data-app-header");
  });

  test("reduced motion stops the rail's slide; without it the slide is 200ms", async ({ page, context }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInAs(page, "admin");
    await saveRailChoice(context, page, null);
    await page.goto("/dashboard");
    await pageShown(page);
    const reduced = await style(rail(page), ["transition-duration"]);
    expect(parseFloat(reduced["transition-duration"]), "reduced motion: about 0").toBeLessThanOrEqual(0.001);

    await page.emulateMedia({ reducedMotion: "no-preference" });
    const full = await style(rail(page), ["transition-property", "transition-duration"]);
    expect(full["transition-property"]).toBe("width");
    expect(full["transition-duration"]).toBe("0.2s");
  });
});

/* ── 5. Segmented controls ───────────────────────────────────────────────── */

test("the dashboard's Period control keeps one current link", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAs(page, "admin");
  // The period control is on the Analytics tab (minimal layout, 24 Nov 2026).
  await page.goto("/dashboard?tab=analytics");
  await pageShown(page);
  const period = page.getByRole("navigation", { name: "Period" });
  await expect(period.locator('a[aria-current="page"]')).toHaveCount(1);
  const current = period.locator('a[aria-current="page"]');
  const s = await style(current, ["background-color", "color"]);
  expect(s).toEqual({ "background-color": WHITE, color: INK });
});

/* ── 6. No page-level horizontal scroll ──────────────────────────────────── */

const SCREENS = [
  "/dashboard",
  "/patients",
  "/calendar",
  "/opd",
  "/doctor",
  "/beds",
  "/billing",
  "/lab",
  "/pharmacy",
  "/masters",
];

for (const [w, h] of [
  [390, 844],
  [1024, 768],
  [1440, 900],
] as const) {
  test(`no page-level horizontal scroll on ten screens at ${w}px`, async ({ page, context }) => {
    await page.setViewportSize({ width: w, height: h });
    await signInAs(page, "admin");
    await saveRailChoice(context, page, null);
    const wide: string[] = [];
    for (const path of SCREENS) {
      await page.goto(path);
      await pageShown(page);
      const { sw, cw } = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      }));
      if (sw > cw + 1) wide.push(`${path}: ${sw} > ${cw}`);
    }
    expect(wide, `screens wider than the window at ${w}px`).toEqual([]);
  });
}
