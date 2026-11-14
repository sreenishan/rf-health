import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { SIDEBAR_COOKIE } from "../src/lib/shell";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Nothing a person acts on or reads as a status is cut off inside a table.
 *
 * Wave 2's visual check passed screens whose tables overflowed their cards at
 * common laptop widths, because the probe never looked inside a scroller or
 * past a card's clipped edge: on /follow-ups at 1024 and 1280 the Book and
 * Cancel buttons and the status badge sat past the card's edge, and on the
 * patient record at 1280 the Recent Visits Record column, with the doctor's
 * Open link to the consultation, was out of view. This locks the fix on the
 * front desk's lists and the patient record, at 1024, 1280 and 1440 (and 390
 * for /opd and /follow-ups, where D22 says phones stop scrolling sideways;
 * and 768 and 390 for the register and every tab of the record, whose rows
 * become stacked records there, so Open and View report stay on screen):
 *
 *  1. every interactive element (link, button, field, summary) and every
 *     status badge (the rounded-chip pill) inside a table sits wholly inside
 *     the visible box of each ancestor that clips it (a table scroller, a
 *     card's overflow-clip, a clamp) and inside the window's width;
 *  2. no table is wider than the box that clips it, so no table scroller
 *     scrolls sideways (from 1024, and at 390 on /opd and /follow-ups);
 *  3. the page itself never scrolls sideways;
 *  4. the appointment summary's values break only between units (a date, a
 *     time, a title and name), and no unit runs past its cell.
 *
 * The rail is in its automatic state (icons at 1024, labelled from 1280), as
 * on a first visit; the worklists are also checked at 1024 with the labelled
 * rail kept open, the narrowest a laptop card gets.
 *
 * READ ONLY: sign-ins and page views. Screens are read as the demo data has
 * them; a screen with no rows to check is skipped with a note, never passed
 * on an empty page.
 */

const LAPTOPS = [1024, 1280, 1440] as const;
const PHONE = 390;
/** Where the record and the register stack their rows (or, for the register at 768, still fit as a table). */
const TABLET_AND_PHONE = [768, PHONE] as const;
const HEIGHT = 900;
/** The Week view's card (its section is labelled "Week of <range>"). */
const WEEK_CARD = 'section[aria-label^="Week of"]';

/** The patient record's tabs, as its `?tab=` takes them ("" is the Overview). */
const RECORD_TABS = ["", "visits", "prescriptions", "investigations", "follow-ups", "surgeries", "documents", "history"];

type Check = { checked: number; problems: string[] };

/**
 * Rules 1 to 3 on the page as it is now. `tablesMustFit` adds rule 2 (off for
 * the tables that keep the usual phone scroll).
 */
async function inspect(page: Page, tablesMustFit: boolean): Promise<Check> {
  return page.evaluate((mustFit) => {
    const INTERACTIVE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"]';
    const BADGE = "span.rounded-chip";
    // The window's content box: where the desk group's 17px transparent edge stands in for a scrollbar, the root's
    // clientWidth still counts that edge, so take it off (0 elsewhere, so the other groups are unchanged).
    const edge = parseFloat(getComputedStyle(document.documentElement).borderRightWidth) || 0;
    const vw = document.documentElement.clientWidth - edge;
    const problems: string[] = [];
    let checked = 0;

    const name = (el: Element) => {
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      return `${el.tagName.toLowerCase()} "${(text || el.getAttribute("aria-label") || "").slice(0, 48)}"`;
    };
    const where = (el: Element) => {
      const t = el.closest('table, [role="table"]');
      const label =
        t?.getAttribute("aria-label") ||
        t?.closest("section")?.querySelector("h2")?.textContent?.trim() ||
        t?.closest("[aria-label]")?.getAttribute("aria-label") ||
        "a table";
      return label;
    };
    /** Each ancestor that clips its content, with the box it shows (padding box, no scrollbar). */
    const clippers = (el: Element) => {
      const out: { el: Element; x: boolean; y: boolean; left: number; right: number; top: number; bottom: number }[] = [];
      for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        const x = cs.overflowX !== "visible";
        const y = cs.overflowY !== "visible";
        if (!x && !y) continue;
        const b = a.getBoundingClientRect();
        const left = b.left + parseFloat(cs.borderLeftWidth);
        const top = b.top + parseFloat(cs.borderTopWidth);
        out.push({ el: a, x, y, left, right: left + a.clientWidth, top, bottom: top + a.clientHeight });
      }
      return out;
    };
    const tag = (a: Element) => `${a.tagName.toLowerCase()}${a.classList.contains("table-scroll") ? ".table-scroll" : ""}`;

    const tables = [...document.querySelectorAll('#main-content table, #main-content [role="table"]')];
    const seen = new Set<Element>();
    for (const t of tables) {
      for (const el of t.querySelectorAll(`${INTERACTIVE}, ${BADGE}`)) {
        if (seen.has(el)) continue;
        seen.add(el);
        // Not drawn, or hidden on purpose (closed <details>, visibility hidden, screen-reader-only copies).
        if (!el.checkVisibility({ visibilityProperty: true })) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) continue;
        checked += 1;
        const at = `[${r.left.toFixed(0)}..${r.right.toFixed(0)}]`;
        if (r.left < -0.5 || r.right > vw + 0.5) {
          problems.push(`${where(el)}: ${name(el)} ${at} leaves the window (0..${vw})`);
          continue;
        }
        for (const c of clippers(el)) {
          const outX = c.x && (r.left < c.left - 0.5 || r.right > c.right + 0.5);
          const outY = c.y && (r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5);
          if (outX || outY) {
            problems.push(
              `${where(el)}: ${name(el)} ${at} is cut off by its ${tag(c.el)} [${c.left.toFixed(0)}..${c.right.toFixed(0)}]`
            );
            break;
          }
        }
      }
    }

    if (mustFit) {
      for (const t of tables) {
        if (!t.checkVisibility()) continue;
        const w = t.getBoundingClientRect().width;
        const box = clippers(t).find((c) => c.x);
        if (box && w > box.right - box.left + 1) {
          problems.push(
            `${where(t)}: the table is ${w.toFixed(0)}px in a ${(box.right - box.left).toFixed(0)}px ${tag(box.el)}, so it scrolls or is cut sideways`
          );
        }
      }
    }

    // With the edge, the root's scrollWidth is at least the whole window, so read the body's overflow instead.
    const sw = edge > 0 ? document.body.scrollWidth : document.documentElement.scrollWidth;
    if (sw > vw + 1) problems.push(`the page scrolls sideways (${sw}px in ${vw}px)`);
    return { checked, problems };
  }, tablesMustFit);
}

/** Opens a page at a width and returns what rules 1 to 3 found, each problem prefixed with where. */
async function check(page: Page, path: string, width: number, tablesMustFit = width >= 1024): Promise<Check> {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.goto(path);
  await pageShown(page);
  const r = await inspect(page, tablesMustFit);
  return { checked: r.checked, problems: r.problems.map((p) => `${path} at ${width}px: ${p}`) };
}

/** Keeps the labelled rail open (the saved choice "expanded"), so a 1024 window gives the card its narrowest width. */
async function keepRailOpen(context: BrowserContext, page: Page): Promise<void> {
  await context.addCookies([{ name: SIDEBAR_COOKIE, value: "0", url: new URL(page.url()).origin }]);
}

/** The record of the patient with the most visits: the record with the most rows in its tabs. */
async function busiestRecord(page: Page): Promise<string | null> {
  await page.goto("/patients?filter=visits&sort=visits");
  await pageShown(page);
  const links = page.locator('#main-content tbody a[href^="/patients/"]');
  if ((await links.count()) === 0) return null;
  const href = await links.first().getAttribute("href");
  return href && /^\/patients\/\d+$/.test(href) ? href : null;
}

/** An appointment page, from this week's list (either side of today), else any listed one. */
async function someAppointment(page: Page): Promise<string | null> {
  for (const url of ["/appointments?view=list&range=next7", "/appointments?view=list&range=past7", "/appointments?view=list"]) {
    await page.goto(url);
    await pageShown(page);
    const hrefs = await page
      .locator('#main-content a[href^="/appointments/"]')
      .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "").filter((h) => /^\/appointments\/\d+$/.test(h)));
    if (hrefs.length > 0) return hrefs[0];
  }
  return null;
}

/** The first link on a page whose href matches `shape` (a record of a list), or null when the list is empty. */
async function firstLink(page: Page, listPath: string, shape: RegExp, selector = '#main-content a[href^="/"]'): Promise<string | null> {
  await page.goto(listPath);
  await pageShown(page);
  const hrefs = await page.locator(selector).evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  return hrefs.find((h) => shape.test(h)) ?? null;
}

/** Rules 1 to 3 at every laptop width, the 1024 window with the labelled rail open, and a tablet and a phone. */
async function everyWidth(page: Page, context: BrowserContext, path: string): Promise<Check> {
  const problems: string[] = [];
  let checked = 0;
  for (const w of [...LAPTOPS, ...TABLET_AND_PHONE]) {
    // From 1024 no table may scroll sideways; below it the tables stack (STACK_640, STACK_500, STACK_860) or, as the
    // Investigations tab (STACK_660), stay tables that fit.
    const r = await check(page, path, w, true);
    problems.push(...r.problems);
    checked += r.checked;
  }
  await keepRailOpen(context, page);
  const narrow = await check(page, path, 1024, true);
  problems.push(...narrow.problems.map((p) => `${p} (rail kept open)`));
  await context.clearCookies({ name: SIDEBAR_COOKIE });
  return { checked: checked + narrow.checked, problems };
}

/** The widths the note is checked at: the tablet-landscape full-width note, the two side-by-side laptops, a wide desktop. */
const NOTE_WIDTHS = [1024, 1280, 1440, 1920] as const;

type NoteCheck = { checked: number; generalExamination: number; problems: string[] };

/**
 * Rule 5, for a clinical note being written (the forms that post a `templateKey`) and the prescription and
 * follow-up choices beside it: a one-line field cannot wrap its prompt and a closed select cannot wrap its
 * choice, so each must fit its box. Every prompt (an input's placeholder, in the font the page draws it in)
 * and every choice of every select (not only the one chosen, since a choice once made must read whole too)
 * is measured against the box's content width. Textareas wrap, so they are not measured. The drug and
 * investigation lists are master data and are left out.
 */
async function promptsAndChoices(page: Page): Promise<NoteCheck> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return page.evaluate(() => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    const problems: string[] = [];
    let checked = 0;
    let generalExamination = 0;

    const widthOf = (text: string, cs: CSSStyleDeclaration, size: string) => {
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${size} ${cs.fontFamily}`;
      return ctx.measureText(text).width;
    };
    const room = (el: HTMLElement, cs: CSSStyleDeclaration) =>
      el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const nameOf = (el: HTMLElement) =>
      (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.replace(/\s+/g, " ").trim()) ||
      el.getAttribute("name") ||
      "a field";

    const notes = [...document.querySelectorAll<HTMLFormElement>('#main-content form:has(input[name="templateKey"])')];
    const fields = new Set<HTMLElement>();
    for (const form of notes) {
      form.querySelectorAll<HTMLElement>('input[placeholder]:not([type="hidden"]), select').forEach((el) => fields.add(el));
    }
    document
      .querySelectorAll<HTMLElement>(
        '#main-content select[name="dose"], #main-content select[name="frequency"], #main-content select[name="duration"], #main-content select[name="dueIn"]'
      )
      .forEach((el) => fields.add(el));

    for (const el of fields) {
      if (!el.checkVisibility()) continue;
      const cs = getComputedStyle(el);
      const box = room(el, cs);
      checked += 1;
      if (el instanceof HTMLSelectElement) {
        const section = el.closest("section")?.querySelector("h3")?.textContent ?? "";
        if (/general examination/i.test(section)) generalExamination += 1;
        for (const o of el.options) {
          const text = o.text.trim();
          const w = widthOf(text, cs, cs.fontSize);
          if (w > box + 0.5) problems.push(`${nameOf(el)}: the choice "${text}" is ${w.toFixed(0)}px in a ${box.toFixed(0)}px box`);
        }
      } else {
        const input = el as HTMLInputElement;
        // The prompt is drawn in the placeholder's own size (a step smaller in the note); where the browser does
        // not report it, the field's own size, which is the stricter test.
        const ph = getComputedStyle(input, "::placeholder");
        const size = ph.fontSize || cs.fontSize;
        // A number field keeps room for its spin buttons, shown on hover.
        const usable = box - (input.type === "number" ? 16 : 0);
        const w = widthOf(input.placeholder, cs, size);
        if (w > usable + 0.5) {
          problems.push(`${nameOf(el)}: the prompt "${input.placeholder}" is ${w.toFixed(0)}px in a ${usable.toFixed(0)}px box`);
        }
      }
    }
    return { checked, generalExamination, problems };
  });
}

/** The first of a list's links (matching `shape`) whose page has a note still to write: the form that posts a `templateKey`. */
async function noteToWrite(page: Page, listPath: string, shape: RegExp): Promise<string | null> {
  await page.goto(listPath);
  await pageShown(page);
  const hrefs = [
    ...new Set(
      (await page.locator('#main-content a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).filter(
        (h) => shape.test(h)
      )
    ),
  ];
  for (const href of hrefs.slice(0, 8)) {
    await page.goto(href);
    await pageShown(page);
    if ((await page.locator('#main-content form input[name="templateKey"]').count()) > 0) return href;
  }
  return null;
}

/**
 * The note in the narrow side-by-side column: at 1280 and 1440 the consultation note cut its approved prompts
 * ("How long, as the pa") and its General Examination choices ("Sel", "Selec"), and the order pad its Dose
 * ("Choose."). Each field's form width now fits its prompt and its choices; this locks that at 1024, 1280, 1440
 * and 1920. READ ONLY: a note is opened, never typed into or signed.
 */
test.describe("nothing in a clinical note being written is cut off", () => {
  test("/doctor/consult/[id]: every prompt and every choice, the General Examination's included, shows whole", async ({ page }) => {
    await signInAs(page, "doctor");
    const consult = await noteToWrite(page, "/doctor", /^\/doctor\/consult\/\d+$/);
    test.skip(!consult, "no visit with a note still to write on the doctor's queue in the current demo data");

    const problems: string[] = [];
    for (const w of NOTE_WIDTHS) {
      await page.setViewportSize({ width: w, height: HEIGHT });
      await page.goto(consult!);
      await pageShown(page);
      const r = await promptsAndChoices(page);
      expect(r.checked, `the note's fields were found to check at ${w}px`).toBeGreaterThan(0);
      // The templates with a General Examination section show its choices at every width.
      if ((await page.locator("#main-content section h3", { hasText: /^General Examination$/i }).count()) > 0) {
        expect(r.generalExamination, `the General Examination choices were checked at ${w}px`).toBeGreaterThan(0);
      }
      problems.push(...r.problems.map((p) => `${consult} at ${w}px: ${p}`));
    }
    expect(problems).toEqual([]);
  });

  test("/doctor/inpatients/[id]: the ward round note's prompts and choices show whole", async ({ page }) => {
    await signInAs(page, "doctor");
    const chart = await noteToWrite(page, "/doctor/inpatients", /^\/doctor\/inpatients\/\d+$/);
    test.skip(!chart, "no inpatient with a round note to write for the doctor in the current demo data");

    const problems: string[] = [];
    for (const w of NOTE_WIDTHS) {
      await page.setViewportSize({ width: w, height: HEIGHT });
      await page.goto(chart!);
      await pageShown(page);
      const r = await promptsAndChoices(page);
      expect(r.checked, `the round note's fields were found to check at ${w}px`).toBeGreaterThan(0);
      problems.push(...r.problems.map((p) => `${chart} at ${w}px: ${p}`));
    }
    expect(problems).toEqual([]);
  });
});

/**
 * The released OPD Queue (Wave 1) at 1440: the "You" marker beside the doctor's name widened the Consultant
 * column, the table took the width from Patient and Vitals, and "Awaiting vitals" and "Casualty" wrapped, so the
 * rows grew. In the table the marker now sits under the name: it starts the line below the name (adding no
 * width to the column), and the Consultant cell is no taller than the Patient cell beside it (adding no height
 * to the row). Checked wherever the queue is a table (1440 when the card is wide enough, and 1920). READ ONLY.
 */
test("/doctor: in the table, the You marker adds no width to the Consultant column and no height to the row", async ({ page }) => {
  await signInAs(page, "doctor");
  const problems: string[] = [];
  let marked = 0;
  // A table from 660px of card (Batch 8), so every laptop width is checked.
  for (const w of [1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width: w, height: HEIGHT });
    await page.goto("/doctor");
    await pageShown(page);
    if (!(await page.locator("#main-content thead").first().isVisible())) continue; // compact rows at this width
    const r = await page.evaluate(() => {
      const out: string[] = [];
      let n = 0;
      for (const you of document.querySelectorAll<HTMLElement>("#main-content tbody [data-you]")) {
        n += 1;
        const row = you.closest("tr")!;
        const consultant = you.parentElement!;
        // The Patient cell's block: the name (the row's first link), the UHID and any triage line.
        const first = row.querySelector<HTMLElement>('a[href^="/doctor/consult/"]')!;
        const patient = first.closest("div")!;
        const name = document.createRange();
        name.selectNodeContents(consultant.firstChild!);
        const [y, c, p, t] = [you, consultant, patient].map((e) => e.getBoundingClientRect()).concat(name.getBoundingClientRect());
        const who = (first.textContent ?? "a row").trim();
        if (y.top < t.bottom - 0.5) out.push(`${who}: the marker sits beside the name, so it widens the Consultant column`);
        if (c.height > p.height + 0.5) out.push(`${who}: the Consultant cell is ${c.height.toFixed(0)}px, taller than the patient's ${p.height.toFixed(0)}px`);
      }
      return { n, out };
    });
    marked += r.n;
    problems.push(...r.out.map((p) => `/doctor at ${w}px: ${p}`));
  }
  test.skip(marked === 0, "no visit of the doctor's own on the queue in table form in the current demo data");
  expect(problems).toEqual([]);
});

/**
 * A bed out of service says why, in full: the Bed Board cut "Electrical or call-bell fault" to "Electrical or
 * call-bell f…" at 1024, 1280 and 1440, and the admit picker clamped "Maintenance: Electrical or call-bell…" at
 * 768 and 1024. A tile's reason (from its title, "<bed> · Maintenance <reason>" on the board, "<bed> ·
 * Maintenance: <reason>" in the picker) must be in the tile's text, with the element holding it neither cut by
 * the tile nor clamped. READ ONLY.
 */
test.describe("a bed's maintenance reason is never cut", () => {
  /** Problems with the reason on every maintenance tile matching `tiles`, its reason read from the title by `reason`. */
  async function reasonsCut(page: Page, tiles: string, reason: string): Promise<{ checked: number; problems: string[] }> {
    return page.evaluate(
      ([sel, rx]) => {
        const problems: string[] = [];
        let checked = 0;
        for (const tile of document.querySelectorAll<HTMLElement>(sel)) {
          const m = new RegExp(rx).exec(tile.getAttribute("title") ?? "");
          if (!m) continue;
          checked += 1;
          const text = m[1].trim();
          // The innermost element holding the reason (its line, not the well around it).
          const holder = [...tile.querySelectorAll<HTMLElement>("span")].filter((s) => (s.textContent ?? "").includes(text)).pop();
          if (!holder) {
            problems.push(`${tile.title}: the reason is not in the tile's text`);
            continue;
          }
          const t = tile.getBoundingClientRect();
          const h = holder.getBoundingClientRect();
          if (h.bottom > t.bottom + 0.5 || h.right > t.right + 0.5) problems.push(`${tile.title}: the reason runs past the tile`);
          if (holder.scrollWidth > holder.clientWidth + 0.5 || holder.scrollHeight > holder.clientHeight + 0.5) {
            problems.push(`${tile.title}: the reason is cut inside its line ("${(holder.textContent ?? "").trim()}")`);
          }
        }
        return { checked, problems };
      },
      [tiles, reason] as const
    );
  }

  test("/beds: the Bed Board shows a maintenance reason in full at 1024, 1280 and 1440", async ({ page, context }) => {
    await signInAs(page, "front_desk");
    const problems: string[] = [];
    let checked = 0;
    const widths: [number, boolean][] = [[1024, false], [1280, false], [1440, false], [1024, true]];
    for (const [w, railOpen] of widths) {
      if (railOpen) await keepRailOpen(context, page);
      await page.setViewportSize({ width: w, height: HEIGHT });
      await page.goto("/beds");
      await pageShown(page);
      const r = await reasonsCut(page, '#main-content a[href^="/beds/"][title*="· Maintenance "]', "· Maintenance (.+)$");
      checked += r.checked;
      problems.push(...r.problems.map((p) => `/beds at ${w}px${railOpen ? " (rail kept open)" : ""}: ${p}`));
    }
    await context.clearCookies({ name: SIDEBAR_COOKIE });
    test.skip(checked === 0, "no bed under maintenance with a reason in the current demo data");
    expect(problems).toEqual([]);
  });

  test("/admissions/[id]/admit: the bed picker shows a maintenance reason in full at 768, 1024 and 1280", async ({ page }) => {
    await signInAs(page, "front_desk");
    const admit = await firstLink(page, "/admissions", /^\/admissions\/\d+\/admit$/, '#main-content a[href$="/admit"]');
    test.skip(!admit, "no admission request in the current demo data");
    const problems: string[] = [];
    let checked = 0;
    for (const w of [768, 1024, 1280]) {
      await page.setViewportSize({ width: w, height: HEIGHT });
      await page.goto(admit!);
      await pageShown(page);
      const r = await reasonsCut(page, '#main-content [aria-disabled="true"][title*="· Maintenance: "]', "· Maintenance: (.+)$");
      checked += r.checked;
      problems.push(...r.problems.map((p) => `${admit} at ${w}px: ${p}`));
    }
    test.skip(checked === 0, "no bed under maintenance with a reason in the picker in the current demo data");
    expect(problems).toEqual([]);
  });
});

/**
 * A stacked record captions each fact once: the recorder's cell reads "Recorded by <name>" (or "Recorder not
 * recorded") by itself, so it carries no "RECORDED BY" caption above it (the Ward Chart's vitals and nursing notes,
 * and the bed page's vitals, at 768 and 390). READ ONLY.
 */
test("stacked vitals and nursing notes say 'Recorded by' once", async ({ page }) => {
  await signInAs(page, "nurse");
  const chart = await firstLink(page, "/nurse/inpatients", /^\/nurse\/inpatients\/\d+$/);
  const bed = await firstLink(page, "/beds", /^\/beds\/\d+$/, '#main-content a[href^="/beds/"][title*="("]');
  test.skip(!chart && !bed, "no patient in the wards in the current demo data");
  const problems: string[] = [];
  let checked = 0;
  for (const path of [chart, bed].filter((p): p is string => !!p)) {
    for (const w of TABLET_AND_PHONE) {
      await page.setViewportSize({ width: w, height: HEIGHT });
      await page.goto(path);
      await pageShown(page);
      const r = await page.evaluate(() => {
        const out: string[] = [];
        let n = 0;
        for (const cell of document.querySelectorAll<HTMLElement>('#main-content tbody [role="cell"]')) {
          const text = (cell.textContent ?? "").trim();
          if (!/^(Recorded by |Recorder not recorded)/.test(text)) continue;
          n += 1;
          // The caption is the cell's `data-label` drawn by CSS: drawn when ::before has content.
          const caption = getComputedStyle(cell, "::before").content;
          const drawn = caption !== "none" && caption !== "normal" && caption !== "";
          if (drawn && (/recorded by/i.test(caption) || /recorded by/i.test(cell.dataset.label ?? ""))) {
            out.push(`"${text}" carries the caption ${caption}`);
          }
        }
        return { n, out };
      });
      checked += r.n;
      problems.push(...r.out.map((p) => `${path} at ${w}px: ${p}`));
    }
  }
  test.skip(checked === 0, "no recorded reading or note in the current demo data");
  expect(problems).toEqual([]);
});

/**
 * Waves 3 and 4 (the clinical, ward, bed, admission and surgery screens): the clip probe found their tables
 * scrolling sideways with data or a control behind the scroll (Admission Requests at 768 and 390, the doctor's
 * chart Vitals at 1280, the bed page's and the ward chart's histories and the patient pickers at 390). Each now
 * fits from 1024 and stacks its records below it; this locks that at 1440, 1280, 1024 (also with the rail open),
 * 768 and 390. READ ONLY.
 */
test.describe("nothing in a clinical or ward table is cut off", () => {
  test("/admissions: the wait, the status and Admit stay in view; on a phone each request is a stacked record", async ({
    page,
    context,
  }) => {
    await signInAs(page, "front_desk");
    await page.goto("/admissions");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no admission request in the current demo data");

    const { checked, problems } = await everyWidth(page, context, "/admissions");
    expect(checked, "Admit and the status badges were found to check").toBeGreaterThan(0);
    expect(problems).toEqual([]);

    await page.setViewportSize({ width: PHONE, height: HEIGHT });
    await page.goto("/admissions");
    await pageShown(page);
    const requests = page.getByRole("table", { name: "Admission requests" });
    await expect(requests.locator("thead")).toBeHidden();
    const admit = requests.getByRole("link", { name: "Admit", exact: true }).first();
    await admit.scrollIntoViewIfNeeded();
    await expect(admit).toBeInViewport({ ratio: 1 });
  });

  test("/beds/[id], occupied: the vitals and the clinical notes fit or stack", async ({ page, context }) => {
    await signInAs(page, "nurse");
    // An occupied tile's title names the patient and the UHID in brackets.
    const bed = await firstLink(page, "/beds", /^\/beds\/\d+$/, '#main-content a[href^="/beds/"][title*="("]');
    test.skip(!bed, "no occupied bed in the current demo data");
    const { problems } = await everyWidth(page, context, bed!);
    expect(problems).toEqual([]);
  });

  test("/nurse/inpatients/[id]: the ward round and nursing notes and the Vitals Chart fit or stack", async ({ page, context }) => {
    await signInAs(page, "nurse");
    const chart = await firstLink(page, "/nurse/inpatients", /^\/nurse\/inpatients\/\d+$/);
    test.skip(!chart, "no patient in the wards in the current demo data");
    const { problems } = await everyWidth(page, context, chart!);
    expect(problems).toEqual([]);
  });

  test("/doctor/inpatients/[id]: the side column's vitals history keeps SpO₂ in view at 1280", async ({ page, context }) => {
    await signInAs(page, "doctor");
    const chart = await firstLink(page, "/doctor/inpatients", /^\/doctor\/inpatients\/\d+$/);
    test.skip(!chart, "no inpatient for the doctor in the current demo data");
    const { problems } = await everyWidth(page, context, chart!);
    expect(problems).toEqual([]);
  });

  test("/surgeries: every list keeps the status and Open in view, a cancelled case's reason included", async ({ page, context }) => {
    await signInAs(page, "doctor");
    const problems: string[] = [];
    let lists = 0;
    for (const tab of ["scheduled", "ready", "awaiting", "pending", "completed", "closed"]) {
      const path = `/surgeries?tab=${tab}`;
      await page.goto(path);
      await pageShown(page);
      if ((await page.locator("#main-content tbody tr").count()) === 0) continue;
      lists += 1;
      problems.push(...(await everyWidth(page, context, path)).problems);
    }
    test.skip(lists === 0, "no surgery case in the current demo data");
    expect(problems).toEqual([]);
  });

  // The patient pickers: Casualty Arrival and Book Appointment share Wave 2's PatientPicker; Plan Surgery has its own.
  for (const [role, path] of [
    ["nurse", "/emergency/new"],
    ["doctor", "/surgeries/new"],
    ["front_desk", "/appointments/new"],
  ] as const) {
    test(`${path}: the patient picker keeps every match's facts in view; on a phone each match is a stacked record`, async ({
      page,
      context,
    }) => {
      await signInAs(page, role);
      await page.goto(path);
      await pageShown(page);
      test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no patient listed by the picker");
      const { problems } = await everyWidth(page, context, path);
      expect(problems).toEqual([]);
    });
  }
});

/**
 * Waves 5 to 7 (the lab, radiology, pharmacy, billing, insurance and records desks, Masters, Audit and Reports):
 * the first pass turned their worklists and ledgers into stacked phone records below 1080px (the insurance
 * lists 1400px) of card, so at 1280 and 1024, and for some at 1440, a laptop read phone cards. On every laptop
 * each is now a table that fits its card, the 1024 window with the labelled rail kept open (the narrowest
 * laptop card, about 679px) and a 768 tablet included; stacked records are for phones. This locks it, on every
 * desk list and the detail screens' ledgers.
 *
 * Measured as a Windows browser lays the page out: with a classic scrollbar's room always taken. A long list's
 * page has one, and it takes 15 to 17px from every card: the 1024 window with the rail kept open gives about
 * 679px instead of 694px, a list beside a side rail at 1280 about 583px instead of 598px. Playwright's Chromium
 * hides scrollbars (and a launch option cannot change that for one group), so every page gets a vertical
 * scrollbar and, where none is drawn, a 17px transparent edge on the right that takes the same room (the widest
 * classic scrollbar); each screen checks that the room is taken.
 *
 *  - at 1024, 1280, 1440, 1536 and 1920, and at 1024 and 1152 with the labelled rail kept open, every table on
 *    the screen is laid out as a table (the table and each of its rows, not a stacked record), nothing in it is
 *    cut off and no table is wider than its card (rules 1 to 3); 1536 is where a side rail or a panel grid
 *    narrows a card again (the Reports census stacked there), 1152 where a list once needed more than 860px;
 *  - at 768 the same: a table, nothing cut off, nothing sideways;
 *  - at 390 nothing sits behind a sideways scroll: no table scrolls or is cut sideways, nothing leaves the
 *    window, and the page does not scroll sideways.
 *
 * READ ONLY: sign-ins and page views. A screen with no table in the current demo data is skipped with a note.
 */
test.describe("every desk worklist and ledger is a table on a laptop and fits a phone", () => {
  // A classic scrollbar's room on every page (Playwright's Chromium hides scrollbars: then a 17px edge).
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const scrollbar = () => {
        // A vertical scrollbar on every page, as a long list's page has; where none is drawn, a 17px edge.
        const s = document.createElement("style");
        s.textContent = "html{overflow-y:scroll}";
        document.head.appendChild(s);
        const drawn = window.innerWidth - document.documentElement.clientWidth;
        if (drawn < 15) s.textContent += `html{border-right:${17 - drawn}px solid transparent}`;
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scrollbar);
      else scrollbar();
    });
  });

  /** Every laptop and desktop window a desk list must be a table at. */
  const DESK_WIDTHS = [...LAPTOPS, 1536, 1920] as const;
  /**
   * The windows checked again with the labelled rail kept open: the narrowest laptop card, where a list once
   * needed 860px, and 1224, where the Masters settings rail sits beside its list from (about 879px of column
   * with a 17px scrollbar, the switch is at 878px, a 1223px window: the narrowest Masters list beside the rail,
   * about 653px inside its border).
   */
  const RAIL_OPEN_WIDTHS = [1024, 1152, 1224] as const;

  /** The visible tables of the page laid out as something other than a table: stacked records. */
  async function stackedTables(page: Page): Promise<string[]> {
    return page.evaluate(() => {
      const out: string[] = [];
      for (const t of document.querySelectorAll<HTMLElement>("#main-content table")) {
        if (!t.checkVisibility()) continue;
        const rows = [...t.querySelectorAll<HTMLElement>("tr")].filter((tr) => tr.checkVisibility());
        if (getComputedStyle(t).display !== "table" || rows.some((tr) => getComputedStyle(tr).display !== "table-row")) {
          out.push(
            t.getAttribute("aria-label") ||
              t.closest("section")?.querySelector("h2")?.textContent?.trim() ||
              t.closest("[aria-label]")?.getAttribute("aria-label") ||
              "a table"
          );
        }
      }
      return out;
    });
  }

  /** The number of tables shown on the page as it is now. */
  async function tablesShown(page: Page): Promise<number> {
    return page.evaluate(() => [...document.querySelectorAll("#main-content table")].filter((t) => t.checkVisibility()).length);
  }

  /**
   * One screen: a table at every laptop and desktop width (the 1024, 1152 and 1224 windows with the labelled rail kept
   * open too) and on a 768 tablet, with nothing cut off; nothing sideways at 390.
   */
  async function deskWidths(
    page: Page,
    context: BrowserContext,
    path: string
  ): Promise<{ tables: number; problems: string[] }> {
    const problems: string[] = [];
    let tables = 0;
    const asTables = async (w: number, note = "") => {
      const r = await check(page, path, w, true);
      problems.push(...r.problems.map((p) => p + note));
      // The scrollbar's room is taken: the page's content is at least 15px narrower than the window.
      const room = await page.evaluate(() => window.innerWidth - document.body.getBoundingClientRect().width);
      if (room < 15) problems.push(`${path} at ${w}px: only ${room}px of the window is left for a scrollbar${note}`);
      tables += await tablesShown(page);
      for (const name of await stackedTables(page)) {
        problems.push(`${path} at ${w}px: ${name}: stacked records at a laptop, desktop or tablet width, not a table${note}`);
      }
    };
    for (const w of DESK_WIDTHS) await asTables(w);
    // The labelled rail kept open (a saved choice): the narrowest laptop card, about 679px at 1024.
    await keepRailOpen(context, page);
    for (const w of RAIL_OPEN_WIDTHS) await asTables(w, " (rail kept open)");
    await context.clearCookies({ name: SIDEBAR_COOKIE });
    // A 768 tablet's card (about 703px): a table as well.
    await asTables(768);
    // A phone: stacked records or a table that fits, never a sideways scroll.
    problems.push(...(await check(page, path, PHONE, true)).problems);
    return { tables, problems };
  }

  const LISTS: { role: Parameters<typeof signInAs>[1]; path: string }[] = [
    { role: "lab", path: "/lab" },
    { role: "lab", path: "/lab/results" },
    { role: "lab", path: "/lab/results?flag=critical" },
    { role: "lab", path: "/lab/reports" },
    { role: "radiology", path: "/radiology" },
    { role: "radiology", path: "/radiology/reports" },
    { role: "pharmacy", path: "/pharmacy" },
    { role: "pharmacy", path: "/pharmacy/indents" },
    { role: "pharmacy", path: "/pharmacy/stock" },
    { role: "billing", path: "/billing" },
    { role: "billing", path: "/billing/history" },
    { role: "insurance", path: "/insurance" },
    { role: "insurance", path: "/insurance/claims" },
    { role: "mrd", path: "/mrd" },
    { role: "mrd", path: "/mrd/records" },
    { role: "admin", path: "/audit" },
    { role: "admin", path: "/audit?view=security" },
    { role: "admin", path: "/masters/services" },
    { role: "admin", path: "/masters/wards" },
    { role: "admin", path: "/masters/beds" },
    { role: "admin", path: "/masters/specialties" },
    { role: "admin", path: "/masters/consultants" },
    { role: "admin", path: "/masters/drugs" },
    { role: "admin", path: "/masters/payers" },
    { role: "admin", path: "/masters/icd" },
    { role: "admin", path: "/masters/users" },
    // Every Reports breakdown is a table from 768; on a phone the census and the revenue breakdowns are stacked
    // records and the footfall tables wrap, so nothing scrolls sideways there either.
    { role: "admin", path: "/reports" },
    // The released register (Wave 2): a table from 660px of card, so also at 1024 with the rail kept open.
    { role: "front_desk", path: "/patients" },
    // Released desk lists (hotfix): Today's OPD and the Admission Requests, tables from 660px of card as well.
    { role: "front_desk", path: "/opd" },
    { role: "front_desk", path: "/admissions" },
  ];

  for (const { role, path } of LISTS) {
    test(`${path}: a table from 1024 to 1920, with the rail kept open and at 768, nothing cut off; nothing sideways at 390`, async ({
      page,
      context,
    }) => {
      await signInAs(page, role);
      const { tables, problems } = await deskWidths(page, context, path);
      test.skip(tables === 0, `no table on ${path} in the current demo data`);
      expect(problems).toEqual([]);
    });
  }

  // Released screens that broke with long data (hotfix): the record's Visits and Prescriptions and the Book OPD
  // consultant list are tables at every laptop, desktop and tablet width (the 1024 window with the rail kept open
  // too), nothing cut off, and nothing sideways on a phone.
  for (const role of ["admin", "front_desk"] as const) {
    test(`/patients/[id] Visits and Prescriptions, as ${role}: tables from 1024 to 1920, with the rail kept open and at 768; nothing sideways at 390`, async ({
      page,
      context,
    }) => {
      await signInAs(page, role);
      const record = await busiestRecord(page);
      test.skip(!record, "no patient with a visit in the current demo data");
      const problems: string[] = [];
      let tables = 0;
      for (const tab of ["visits", "prescriptions"]) {
        const r = await deskWidths(page, context, `${record}?tab=${tab}`);
        problems.push(...r.problems);
        tables += r.tables;
      }
      test.skip(tables === 0, "no visit or prescription on the record in the current demo data");
      expect(problems).toEqual([]);
    });
  }

  test("/patients/[id]/book-opd: the consultant list is a table from 1024 to 1920, with the rail kept open and at 768; nothing sideways at 390", async ({
    page,
    context,
  }) => {
    await signInAs(page, "front_desk");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");
    const { tables, problems } = await deskWidths(page, context, `${record}/book-opd`);
    expect(tables, "the consultant table was found").toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  test("/doctor: the OPD Queue is a table at 1440 and 1920 with a classic scrollbar, nothing cut off", async ({ page }) => {
    await signInAs(page, "doctor");
    const problems: string[] = [];
    let tables = 0;
    for (const w of [1440, 1920]) {
      problems.push(...(await check(page, "/doctor", w, true)).problems);
      tables += await tablesShown(page);
      for (const name of await stackedTables(page)) problems.push(`/doctor at ${w}px: ${name}: stacked records, not a table`);
    }
    test.skip(tables === 0, "no OPD visit today in the current demo data");
    expect(problems).toEqual([]);
  });

  test("/doctor/inpatients: Open Chart and every cell stay inside the card at 1024, 1280 and 1440 with a classic scrollbar", async ({
    page,
  }) => {
    await signInAs(page, "doctor");
    const problems: string[] = [];
    let checked = 0;
    for (const w of LAPTOPS) {
      const r = await check(page, "/doctor/inpatients", w, true);
      problems.push(...r.problems);
      checked += r.checked;
    }
    test.skip(checked === 0, "no inpatient in the current demo data");
    expect(problems).toEqual([]);
  });

  test("/appointments?view=week: the week fits the card at 1024, 1280 and 1440 with a classic scrollbar", async ({ page }) => {
    await signInAs(page, "front_desk");
    // The week box scrolls down by design (its header rows stay pinned), so only its sideways fit is checked here:
    // every day column inside the box at rest, and the page itself never wider than the window.
    const problems: string[] = [];
    for (const w of LAPTOPS) {
      await page.setViewportSize({ width: w, height: HEIGHT });
      await page.goto("/appointments?view=week");
      await pageShown(page);
      // The timetable itself is shown here (a check on a hidden box would pass on nothing).
      await expect(page.locator("[data-week-grid]"), `the timetable at ${w}px`).toBeVisible();
      const r = await page.locator("[data-week-grid]").evaluate((g) => ({
        hidden: g.scrollWidth - g.clientWidth,
        page: document.body.scrollWidth - document.documentElement.clientWidth,
      }));
      if (r.hidden > 1) problems.push(`/appointments?view=week at ${w}px: the week scrolls sideways by ${r.hidden}px`);
      if (r.page > 1) problems.push(`/appointments?view=week at ${w}px: the page scrolls sideways by ${r.page}px`);
      const card = await page.locator(WEEK_CARD).evaluate((c) => c.scrollWidth - c.clientWidth);
      if (card !== 0) problems.push(`/appointments?view=week at ${w}px: the Week card clips ${card}px sideways`);
    }
    expect(problems).toEqual([]);
  });

  /** Everything drawn inside a box sits inside its width, no ellipsis hides words for good, the page never scrolls sideways. */
  async function cutInside(page: Page, selector: string, at: string): Promise<string[]> {
    const r = await page.locator(selector).first().evaluate((box) => {
      const out: string[] = [];
      const b = box.getBoundingClientRect();
      if (box.scrollWidth - box.clientWidth !== 0) out.push(`clips ${box.scrollWidth - box.clientWidth}px sideways`);
      for (const el of box.querySelectorAll<HTMLElement>("*")) {
        if (!el.checkVisibility({ visibilityProperty: true })) continue;
        const e = el.getBoundingClientRect();
        if (e.width <= 1 || e.height <= 1) continue;
        const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
        if (e.left < b.left - 0.5 || e.right > b.right + 0.5)
          out.push(`${el.tagName.toLowerCase()} "${text}" [${e.left.toFixed(0)}..${e.right.toFixed(0)}] leaves [${b.left.toFixed(0)}..${b.right.toFixed(0)}]`);
        if (getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth && !el.closest("[title]"))
          out.push(`${el.tagName.toLowerCase()} "${text}" is cut with an ellipsis and no title`);
      }
      const page = document.body.scrollWidth - document.documentElement.clientWidth;
      if (page > 1) out.push(`the page scrolls sideways by ${page}px`);
      return out;
    });
    return r.map((p) => `${at}: ${p}`);
  }

  test("/appointments?view=week at 768, at 1024 with the rail kept open and at 390: the day-by-day agenda, nothing cut off", async ({
    page,
    context,
  }) => {
    await signInAs(page, "front_desk");
    const problems: string[] = [];
    for (const [w, open] of [
      [768, false],
      [1024, true],
      [PHONE, false],
    ] as const) {
      await context.clearCookies({ name: SIDEBAR_COOKIE });
      if (open) await keepRailOpen(context, page);
      await page.setViewportSize({ width: w, height: HEIGHT });
      await page.goto("/appointments?view=week");
      await pageShown(page);
      const at = `/appointments?view=week at ${w}px${open ? " (rail kept open)" : ""}`;
      await expect(page.locator("[data-week-grid]"), `no timetable: ${at}`).toBeHidden();
      await expect(page.locator(`${WEEK_CARD} > ol`), `the agenda: ${at}`).toBeVisible();
      problems.push(...(await cutInside(page, WEEK_CARD, at)));
    }
    await context.clearCookies({ name: SIDEBAR_COOKIE });
    expect(problems).toEqual([]);
  });

  test("/appointments?dept=: the smallest department's doctors and Book slots sit inside the board at 1024 (rail kept open too), 1280 and 1440", async ({
    page,
    context,
  }) => {
    await signInAs(page, "front_desk");
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await page.goto("/appointments");
    await pageShown(page);
    const chips = page.getByRole("navigation", { name: "Department" }).getByRole("link");
    test.skip((await chips.count()) < 3, "the demo data has one department");
    // The department with the fewest consultants: the one every laptop card must hold whole.
    let smallest = { href: "", n: Infinity };
    for (const href of await chips.evaluateAll((as) => as.slice(1).map((a) => a.getAttribute("href") ?? ""))) {
      await page.goto(href);
      const n = await page.locator('[data-day-grid] thead th[scope="col"]').count();
      if (n > 0 && n < smallest.n) smallest = { href, n };
    }
    test.skip(smallest.n > 4, "no department in the demo data has four consultants or fewer");
    const problems: string[] = [];
    for (const [w, open] of [
      [1024, true],
      [1024, false],
      [1280, false],
      [1440, false],
    ] as const) {
      await context.clearCookies({ name: SIDEBAR_COOKIE });
      if (open) await keepRailOpen(context, page);
      await page.setViewportSize({ width: w, height: HEIGHT });
      await page.goto(smallest.href);
      await pageShown(page);
      const at = `${smallest.href} at ${w}px${open ? " (rail kept open)" : ""}`;
      const r = await page.locator("[data-day-grid]").evaluate((g) => {
        const b = g.getBoundingClientRect();
        const right = b.left + g.clientWidth;
        const out: string[] = [];
        if (g.scrollWidth - g.clientWidth > 1) out.push(`the board scrolls sideways by ${g.scrollWidth - g.clientWidth}px`);
        for (const el of g.querySelectorAll<HTMLElement>('thead th[scope="col"], a[href^="/appointments/new"]')) {
          const e = el.getBoundingClientRect();
          if (e.left < b.left - 0.5 || e.right > right + 0.5)
            out.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 32)}" [${e.left.toFixed(0)}..${e.right.toFixed(0)}] is outside the board [${b.left.toFixed(0)}..${right.toFixed(0)}]`);
        }
        const page = document.body.scrollWidth - document.documentElement.clientWidth;
        if (page > 1) out.push(`the page scrolls sideways by ${page}px`);
        return out;
      });
      problems.push(...r.map((p) => `${at}: ${p}`));
    }
    await context.clearCookies({ name: SIDEBAR_COOKIE });
    expect(problems).toEqual([]);
  });

  test("Batch 9: /appointments?view=week&dept= and ?view=list&dept=: the department chips inside the card at 1440, 1280, 1024 (rail kept open too), 768 and 390, nothing sideways", async ({
    page,
    context,
  }) => {
    await signInAs(page, "front_desk");
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await page.goto("/appointments?view=week");
    await pageShown(page);
    const chips = page.getByRole("navigation", { name: "Department" }).getByRole("link");
    test.skip((await chips.count()) < 3, "the demo data has one department");
    // The department with the longest name: the chip most likely to run past a phone's card.
    const names = await chips.evaluateAll((as) => as.slice(1).map((a) => a.getAttribute("aria-label") ?? ""));
    const dept = names.reduce((a, b) => (b.length > a.length ? b : a));
    const problems: string[] = [];
    for (const [w, open] of [
      [1440, false],
      [1280, false],
      [1024, false],
      [1024, true],
      [768, false],
      [PHONE, false],
    ] as const) {
      await context.clearCookies({ name: SIDEBAR_COOKIE });
      if (open) await keepRailOpen(context, page);
      await page.setViewportSize({ width: w, height: HEIGHT });
      for (const [path, card] of [
        [`/appointments?${new URLSearchParams({ view: "week", dept })}`, WEEK_CARD],
        [`/appointments?${new URLSearchParams({ view: "list", range: "next7", dept })}`, 'section[aria-label="Appointment list"]'],
      ] as const) {
        await page.goto(path);
        await pageShown(page);
        const at = `${path} at ${w}px${open ? " (rail kept open)" : ""}`;
        const filter = page.locator(card).getByRole("navigation", { name: "Department" });
        await expect(filter, `the chips inside the card: ${at}`).toBeVisible();
        await expect(filter.getByRole("link", { name: dept, exact: true }), at).toHaveAttribute("aria-current", "true");
        // The chips themselves: inside the card, no word cut off.
        problems.push(...(await cutInside(page, `${card} nav[aria-label="Department"]`, at)));
        if (card === WEEK_CARD) {
          const table = await page.locator("[data-week-grid]").isVisible();
          if (table) {
            const r = await page.locator("[data-week-grid]").evaluate((g) => g.scrollWidth - g.clientWidth);
            if (r > 1) problems.push(`${at}: the week scrolls sideways by ${r}px`);
          } else problems.push(...(await cutInside(page, WEEK_CARD, at)));
        }
        const r = await page.evaluate(() => document.body.scrollWidth - document.documentElement.clientWidth);
        if (r > 1) problems.push(`${at}: the page scrolls sideways by ${r}px`);
      }
    }
    await context.clearCookies({ name: SIDEBAR_COOKIE });
    expect(problems).toEqual([]);
  });

  /**
   * Batch 8 (D8 remainder): the released lists that were still stacked records at 768 and at 1024 with the rail
   * kept open are tables there, two related facts sharing a cell under an "A / B" heading. Each is a table from
   * 1024 to 1920, with the rail kept open and at 768, nothing cut off, nothing sideways at 390; and in the two
   * narrowest desk cards (768, and 1024 with the rail kept open) every table needs at least 12px less than its card.
   */
  async function tooTight(page: Page, at: string): Promise<string[]> {
    const r = await page.evaluate(() => {
      const out: string[] = [];
      for (const t of document.querySelectorAll<HTMLElement>("#main-content table")) {
        if (!t.checkVisibility() || getComputedStyle(t).display !== "table") continue;
        let card: number | null = null;
        for (let a = t.parentElement; a; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (cs.containerType !== "normal") {
            card = a.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
            break;
          }
        }
        if (card === null) continue;
        const prev = t.style.getPropertyValue("width");
        t.style.setProperty("width", "min-content", "important");
        const needed = t.getBoundingClientRect().width;
        t.style.removeProperty("width");
        if (prev) t.style.setProperty("width", prev);
        const name = t.getAttribute("aria-label") || t.closest("section")?.querySelector("h2")?.textContent?.trim() || "a table";
        if (card - needed < 12) out.push(`${name} needs ${needed.toFixed(0)}px in a ${card.toFixed(0)}px card (under 12px spare)`);
      }
      return out;
    });
    return r.map((p) => `${at}: ${p}`);
  }

  async function batch8Widths(page: Page, context: BrowserContext, path: string) {
    const { tables, problems } = await deskWidths(page, context, path);
    for (const [w, open] of [
      [768, false],
      [1024, true],
    ] as const) {
      await context.clearCookies({ name: SIDEBAR_COOKIE });
      if (open) await keepRailOpen(context, page);
      await page.setViewportSize({ width: w, height: HEIGHT });
      await page.goto(path);
      await pageShown(page);
      problems.push(...(await tooTight(page, `${path} at ${w}px${open ? " (rail kept open)" : ""}`)));
    }
    await context.clearCookies({ name: SIDEBAR_COOKIE });
    return { tables, problems };
  }

  const BATCH8_LISTS: { role: Parameters<typeof signInAs>[1]; path: string }[] = [
    { role: "doctor", path: "/doctor" },
    { role: "nurse", path: "/nurse" },
    { role: "doctor", path: "/emergency" },
    { role: "doctor", path: "/doctor/inpatients" },
    { role: "nurse", path: "/nurse/inpatients" },
    { role: "front_desk", path: "/follow-ups?view=all" },
    // Screen fixes (1 Nov 2026): the Appointments List view, a table from 660px of its box with long names wrapped.
    { role: "front_desk", path: "/appointments?view=list&range=next7" },
  ];

  for (const { role, path } of BATCH8_LISTS) {
    test(`${path}: a table from 1024 to 1920, with the rail kept open and at 768 (12px spare), nothing cut off; nothing sideways at 390`, async ({
      page,
      context,
    }) => {
      await signInAs(page, role);
      const { tables, problems } = await batch8Widths(page, context, path);
      test.skip(tables === 0, `no table on ${path} in the current demo data`);
      expect(problems).toEqual([]);
    });
  }

  test("/patients/[id]?tab=investigations: Laboratory and Imaging are tables from 1024 to 1920, with the rail kept open and at 768 (12px spare); nothing sideways at 390", async ({
    page,
    context,
  }) => {
    await signInAs(page, "doctor");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");
    const { tables, problems } = await batch8Widths(page, context, `${record}?tab=investigations`);
    test.skip(tables === 0, "no lab or imaging order on the record in the current demo data");
    expect(problems).toEqual([]);
  });

  // A landscape phone or small tablet (a 640 or 705 window, a 575 or 640px card): each Masters list is a table
  // that fits or stacked records (STACK_550, STACK_600, STACK_652), never a sideways scroll.
  test("every Masters list in a 640 and a 705 window: nothing sideways, nothing cut off", async ({ page }) => {
    await signInAs(page, "admin");
    const problems: string[] = [];
    for (const { path } of LISTS.filter((l) => l.path.startsWith("/masters/"))) {
      for (const w of [640, 705]) problems.push(...(await check(page, path, w, true)).problems);
    }
    expect(problems).toEqual([]);
  });

  // The detail screens' ledgers, each opened from its list: the record as the first link of its shape.
  const DETAILS: { role: Parameters<typeof signInAs>[1]; list: string; shape: RegExp; what: string }[] = [
    { role: "billing", list: "/billing/history", shape: /^\/billing\/\d+$/, what: "a raised bill" },
    { role: "billing", list: "/billing", shape: /^\/billing\/\d+$/, what: "a bill still being posted" },
    { role: "pharmacy", list: "/pharmacy", shape: /^\/pharmacy\/\d+$/, what: "a dispensing sheet" },
    { role: "insurance", list: "/insurance", shape: /^\/insurance\/\d+$/, what: "a pre-authorisation" },
    { role: "insurance", list: "/insurance/claims", shape: /^\/insurance\/claims\/\d+$/, what: "a claim" },
    { role: "lab", list: "/lab/reports", shape: /^\/lab\/results\/\d+$/, what: "a released lab order" },
    { role: "lab", list: "/lab/results", shape: /^\/lab\/results\/\d+$/, what: "a lab order still being resulted" },
    { role: "admin", list: "/masters/specialties", shape: /^\/masters\/specialties\?edit=\d+/, what: "a specialty's note fields" },
  ];

  for (const { role, list, shape, what } of DETAILS) {
    test(`${what} (from ${list}): a table from 1024 to 1920, with the rail kept open and at 768, nothing cut off; nothing sideways at 390`, async ({
      page,
      context,
    }) => {
      await signInAs(page, role);
      const href = await firstLink(page, list, shape);
      test.skip(!href, `no ${what} on ${list} in the current demo data`);
      const path = href!.replace(/#.*$/, "");
      const { tables, problems } = await deskWidths(page, context, path);
      test.skip(tables === 0, `no table on ${path} in the current demo data`);
      expect(problems).toEqual([]);
    });
  }
});

test.describe("nothing in a table is cut off", () => {
  test("/follow-ups: Book, Cancel, Open and the status stay inside the card, from a phone to 1440", async ({ page, context }) => {
    await signInAs(page, "front_desk");
    const path = "/follow-ups?view=all";
    await page.goto(path);
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no follow-up in the current demo data");

    const problems: string[] = [];
    let checked = 0;
    for (const w of [...LAPTOPS, 768, PHONE]) {
      // A table from 768 (Batch 8: from 660px of card); D22: on a phone the list is stacked rows, nothing sideways.
      const r = await check(page, path, w, true);
      problems.push(...r.problems);
      checked += r.checked;
    }
    await keepRailOpen(context, page);
    const narrow = await check(page, path, 1024, true);
    problems.push(...narrow.problems.map((p) => `${p} (rail kept open)`));

    expect(checked, "links, buttons and badges were found to check").toBeGreaterThan(0);
    expect(problems).toEqual([]);
    // The row actions keep the names the follow-up journey presses (tests/followups.spec.ts).
    const book = page.getByRole("link", { name: /^Book appointment for / });
    if ((await book.count()) > 0) await expect(book.first()).toBeVisible();
  });

  test("/opd: the status and Close visit stay in view; on a phone each visit is a stacked row", async ({ page, context }) => {
    await signInAs(page, "front_desk");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no OPD visit today in the current demo data");

    const problems: string[] = [];
    for (const w of [...LAPTOPS, PHONE]) problems.push(...(await check(page, "/opd", w, true)).problems);
    await keepRailOpen(context, page);
    problems.push(...(await check(page, "/opd", 1024, true)).problems.map((p) => `${p} (rail kept open)`));
    expect(problems).toEqual([]);

    // At 390 the column headers step aside and each visit is one stacked row: the patient, then its status
    // badge below it, both within the window's width.
    await page.setViewportSize({ width: PHONE, height: HEIGHT });
    await page.goto("/opd");
    await pageShown(page);
    await expect(page.locator("#main-content thead")).toBeHidden();
    const first = page.locator("#main-content tbody tr").first();
    const cell = first.locator("[data-patient-cell]");
    const badge = first.locator("span.rounded-chip").first();
    await cell.scrollIntoViewIfNeeded();
    await expect(cell).toBeVisible();
    await expect(badge).toBeVisible();
    const [c, b] = [(await cell.boundingBox())!, (await badge.boundingBox())!];
    expect(b.y, "the status sits below the patient, not in a column beside it").toBeGreaterThan(c.y + c.height - 1);
    expect(b.x + b.width, "the status is within the window").toBeLessThanOrEqual(PHONE);
  });

  test("/patients: every column of the register fits the card at 1024, 1280 and 1440", async ({ page, context }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no patient in the current demo data");

    const problems: string[] = [];
    for (const w of LAPTOPS) problems.push(...(await check(page, "/patients", w)).problems);
    await keepRailOpen(context, page);
    problems.push(...(await check(page, "/patients", 1024)).problems.map((p) => `${p} (rail kept open)`));
    expect(problems).toEqual([]);

    // Last Visit is the register's last column: in view at 1280, the width the finding was seen at.
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    await page.goto("/patients");
    await pageShown(page);
    await expect(page.locator("#main-content thead th").last()).toHaveText(/^Last Visit/);
    await expect(page.locator("#main-content thead th").last()).toBeInViewport({ ratio: 1 });
  });

  test("/patients/[id]: the Overview and every tab, as the doctor; Recent Visits keeps Open in view", async ({ page }) => {
    await signInAs(page, "doctor");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");

    const problems: string[] = [];
    for (const w of LAPTOPS) {
      for (const tab of RECORD_TABS) {
        problems.push(...(await check(page, tab ? `${record}?tab=${tab}` : record!, w)).problems);
      }
    }
    expect(problems).toEqual([]);

    // The finding itself: at 1280 the Overview's Recent Visits shows its Record column.
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    await page.goto(record!);
    await pageShown(page);
    const recent = page.locator("section").filter({ has: page.getByRole("heading", { name: "Recent Visits" }) }).first();
    const header = recent.locator("thead th").last();
    await expect(header).toHaveText(/^Record$/i);
    const box = (await recent.boundingBox())!;
    const th = (await header.boundingBox())!;
    expect(th.x + th.width, "the Record column ends inside the panel").toBeLessThanOrEqual(box.x + box.width + 0.5);
  });

  test("/patients/[id] on a tablet and a phone: every tab's rows are stacked records, nothing behind a sideways scroll", async ({
    page,
  }) => {
    await signInAs(page, "doctor");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");

    const problems: string[] = [];
    let checked = 0;
    for (const w of TABLET_AND_PHONE) {
      for (const tab of RECORD_TABS) {
        const r = await check(page, tab ? `${record}?tab=${tab}` : record!, w, true);
        problems.push(...r.problems);
        checked += r.checked;
      }
    }
    expect(checked, "links and badges in the record's tables were found to check").toBeGreaterThan(0);
    expect(problems).toEqual([]);

    // The finding at 390: the Overview's Recent Visits keeps the doctor's Open link on screen, with no column titles
    // (each visit is a stacked record).
    await page.setViewportSize({ width: PHONE, height: HEIGHT });
    await page.goto(record!);
    await pageShown(page);
    const recent = page.locator("section").filter({ has: page.getByRole("heading", { name: "Recent Visits" }) }).first();
    await expect(recent.locator("thead")).toBeHidden();
    const open = recent.getByRole("link", { name: /^(Open|View)$/ });
    if ((await open.count()) > 0) {
      await open.first().scrollIntoViewIfNeeded();
      await expect(open.first()).toBeInViewport({ ratio: 1 });
    }
  });

  test("/patients on a tablet and a phone: the register fits or stacks, and its sort links stay in view", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no patient in the current demo data");

    const problems: string[] = [];
    for (const w of TABLET_AND_PHONE) problems.push(...(await check(page, "/patients", w, true)).problems);
    expect(problems).toEqual([]);

    // At 390 each patient is a stacked record; the four sorting titles stay above the list as links, all on screen.
    await page.setViewportSize({ width: PHONE, height: HEIGHT });
    await page.goto("/patients");
    await pageShown(page);
    const sorts = page.locator("#main-content thead a");
    await expect(sorts).toHaveText([/^Patient/, /^Registered/, /^Visits/, /^Last Visit/]);
    for (const link of await sorts.all()) await expect(link).toBeInViewport({ ratio: 1 });
  });

  test("/patients/[id]: the Overview as the front desk", async ({ page }) => {
    await signInAs(page, "front_desk");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");
    const problems: string[] = [];
    for (const w of LAPTOPS) problems.push(...(await check(page, record!, w)).problems);
    expect(problems).toEqual([]);
  });

  test("/patients/[id]/book-opd: the consultant table fits at 1024, 1280 and 1440", async ({ page }) => {
    await signInAs(page, "front_desk");
    const record = await busiestRecord(page);
    test.skip(!record, "no patient with a visit in the current demo data");
    const problems: string[] = [];
    let checked = 0;
    for (const w of LAPTOPS) {
      const r = await check(page, `${record}/book-opd`, w);
      problems.push(...r.problems);
      checked += r.checked;
    }
    expect(checked, "the consultant radios were found to check").toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  test("/appointments/[id]: nothing cut off, and the summary breaks only between units", async ({ page }) => {
    await signInAs(page, "front_desk");
    const appointment = await someAppointment(page);
    test.skip(!appointment, "no appointment in the current demo data");

    const problems: string[] = [];
    for (const w of [...LAPTOPS, PHONE]) {
      const r = await check(page, appointment!, w, w >= 1024);
      problems.push(...r.problems);
      // Rule 4: each no-wrap unit (a date, a time, a title and name) is one line, inside its cell.
      const units = await page.getByRole("region", { name: "Appointment summary" }).evaluate((region) => {
        const out: string[] = [];
        for (const u of region.querySelectorAll<HTMLElement>("li .whitespace-nowrap")) {
          const cell = u.closest("li")!;
          const c = cell.getBoundingClientRect();
          const r = u.getBoundingClientRect();
          const text = (u.textContent ?? "").trim();
          // One box per text node, not per line (a unit such as "24 Oct 2026 ·" is two text nodes on one line):
          // the unit breaks only when its boxes sit on different lines.
          const tops = [...u.getClientRects()].filter((b) => b.width > 0).map((b) => b.top);
          if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 4) out.push(`"${text}" breaks across lines`);
          if (r.right > c.right + 0.5 || r.left < c.left - 0.5) out.push(`"${text}" runs past its cell`);
        }
        return out;
      });
      problems.push(...units.map((u) => `${appointment} at ${w}px: Appointment summary: ${u}`));
    }
    expect(problems).toEqual([]);
  });
});
