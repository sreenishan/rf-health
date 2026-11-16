import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Locator vocabulary for the HMS demo.
 *
 * Two facts about this codebase shape everything below:
 *
 * 1. `<Field>` (src/components/ui/field.tsx) renders a bare `<label>` with no
 *    `htmlFor`, and the controls carry no `id`. So `page.getByLabel()` finds
 *    nothing. `control()` walks from the visible label text to the control that
 *    immediately follows it, which is the accessible-by-eye equivalent and is
 *    the only label-driven way to reach these inputs.
 *
 * 2. Every mutation is a server action followed by `redirect()`, i.e. a real
 *    navigation. Nothing here waits on a timeout — it waits on a URL or on
 *    content that only exists after the write landed.
 */

/* ── Text and money ──────────────────────────────────────────────────────── */

/** Escape a runtime string (a patient name, a bed number) for use in a RegExp. */
export function rx(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Pull the magnitude out of a rendered rupee figure: "₹1,23,456" → 123456,
 * "− ₹20,000" → 20000. Sign is carried by the row's label on every screen that
 * prints one, so callers reason about direction from the label, not the glyph.
 */
export function parseRupees(text: string): number {
  const match = text.match(/₹\s*([\d,]+)/);
  if (!match) throw new Error(`No rupee figure found in ${JSON.stringify(text)}`);
  return Number(match[1].replace(/,/g, ""));
}

/**
 * Read one row of a printed/rendered `<dl>` settlement block by its `<dt>`
 * label, returning the rupee magnitude in the adjacent `<dd>`.
 */
export async function settlementAmount(scope: Page | Locator, label: RegExp): Promise<number> {
  const term = scope.locator("dt").filter({ hasText: label }).first();
  await expect(term, `settlement row ${label}`).toBeVisible();
  const value = term.locator("xpath=following-sibling::dd[1]");
  return parseRupees(await value.innerText());
}

/* ── Fields ──────────────────────────────────────────────────────────────── */

/**
 * The control belonging to a visible label. Always pass the tightest scope you
 * have — several screens render the same label ("Duration", "Category") in two
 * different forms at once.
 */
export function control(scope: Page | Locator, label: RegExp): Locator {
  return scope
    .locator("label")
    .filter({ hasText: label })
    .first()
    .locator("xpath=following-sibling::*[self::input or self::select or self::textarea][1]");
}

/** Type into the input/textarea that belongs to `label`. */
export async function fillField(scope: Page | Locator, label: RegExp, value: string) {
  await control(scope, label).fill(value);
}

/** Choose an option, by its visible text, in the select that belongs to `label`. */
export async function selectField(scope: Page | Locator, label: RegExp, optionLabel: string) {
  await control(scope, label).selectOption({ label: optionLabel });
}

/** True when a labelled control is present on screen at all. */
export async function hasField(scope: Page | Locator, label: RegExp): Promise<boolean> {
  return (await scope.locator("label").filter({ hasText: label }).count()) > 0;
}

/**
 * Fill every still-empty `required` control inside a form.
 *
 * The clinical note forms render from per-specialty JSON templates, so the exact
 * field list is data, not code — a template can gain a required field without
 * this test knowing its name. This sweep keeps the journey submittable while
 * the explicitly named fields (chief complaint, diagnosis, …) are still filled
 * with real clinical text by the caller.
 */
export async function fillRemainingRequired(form: Locator, fallbackText: string) {
  const required = form.locator("input[required], textarea[required], select[required]");
  const count = await required.count();

  for (let i = 0; i < count; i++) {
    const field = required.nth(i);
    const [tag, type] = await field.evaluate((el) => [
      el.tagName.toLowerCase(),
      (el as HTMLInputElement).type ?? "",
    ]);

    // Radios and checkboxes are chosen deliberately by the journey, never swept.
    if (["hidden", "radio", "checkbox", "file", "submit"].includes(type)) continue;
    if ((await field.inputValue()).trim() !== "") continue;

    if (tag === "select") {
      const firstReal = await field.evaluate((el) => {
        const select = el as HTMLSelectElement;
        const option = Array.from(select.options).find((o) => o.value !== "" && !o.disabled);
        return option?.value ?? "";
      });
      if (firstReal) await field.selectOption(firstReal);
    } else if (type === "number") {
      await field.fill("1");
    } else {
      await field.fill(fallbackText);
    }
  }
}

/**
 * Set a date/datetime field only if the screen actually has one.
 *
 * The admission form is being extended with an "Admitted On" datetime by
 * another workstream. The journey must set it when it exists and stay green
 * when it does not, so this resolves the field three ways — by label, by a
 * conventional field name, then by input type — and quietly returns false if
 * none of them are on the page.
 *
 * The value typed never lies outside the field's own `min`/`max`. A field
 * bounded by "now" (Admitted On's max is the server's clock, to the minute, as
 * it rendered the page) would otherwise refuse the test's own `new Date()`
 * once a minute boundary passes between the render and the fill: the browser
 * blocks the submit ("Value must be ... or earlier") and nothing is posted.
 * The values share one fixed-width format, so they compare as strings.
 */
export async function setOptionalDateTime(
  form: Locator,
  labelPattern: RegExp,
  when: Date
): Promise<boolean> {
  let field: Locator | null = null;

  if (await hasField(form, labelPattern)) {
    field = control(form, labelPattern);
  } else if ((await form.locator('input[name="admittedAt"]').count()) > 0) {
    field = form.locator('input[name="admittedAt"]').first();
  } else if ((await form.locator('input[type="datetime-local"]').count()) > 0) {
    field = form.locator('input[type="datetime-local"]').first();
  }

  if (!field) return false;

  const type = (await field.getAttribute("type")) ?? "text";
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
  const time = `${pad(when.getHours())}:${pad(when.getMinutes())}`;

  let value = type === "date" ? date : type === "time" ? time : `${date}T${time}`;
  const max = await field.getAttribute("max");
  const min = await field.getAttribute("min");
  if (max && value > max) value = max;
  if (min && value < min) value = min;
  await field.fill(value);

  return true;
}

/* ── Structure ───────────────────────────────────────────────────────────── */

/**
 * A `<Panel>` located by its heading. Panels are `<section>` wrappers with an
 * `<h2>` title, which is how every screen in this app groups a form.
 */
export function panel(page: Page, title: RegExp | string): Locator {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: title }) })
    .first();
}

/**
 * D-43 (owner decision A): on the doctor's inpatient chart the discharge form
 * sits behind "Start discharge" (`details[data-start-discharge]`). Opens it
 * before the form is used, and does nothing when it is already open (the page
 * opens it itself once a discharge draft is put back). Retried, because the
 * page's script may open it between the check and the click.
 */
export async function startDischarge(page: Page): Promise<void> {
  const disclosure = page.locator("details[data-start-discharge]");
  await expect(disclosure, "the chart offers Start discharge").toHaveCount(1);
  const isOpen = () => disclosure.evaluate((d) => (d as HTMLDetailsElement).open);
  await expect(async () => {
    if (!(await isOpen())) await disclosure.locator("summary").click();
    expect(await isOpen(), "the discharge form is open").toBe(true);
  }).toPass({ timeout: 10_000 });
}

/**
 * The error screens' headings: "Unable to load this page"
 * (`app/(app)/error.tsx`) and "Unable to prepare this document"
 * (`app/(print)/error.tsx`).
 */
export const ERROR_SCREEN = /^Unable to (load this page|prepare this document)$/;

/**
 * The not-found screen's heading (`app/(app)/not-found.tsx`). Since UI-25 it
 * is the screen's h1 (StatusScreen); it used to be an h3, so pageShown could
 * never pass on it. pageShown keeps it that way.
 */
export const NOT_FOUND_SCREEN = /^This page could not be found$/;

/**
 * Wait until the page's own content is on screen. page.goto resolves on the
 * load event, but React 19.2+ (Next 16) reveals streamed content a moment
 * later, so a count(), innerText() or toHaveCount(0) read straight after goto
 * can see only the loading skeleton. Screens built on PageHeader render an h1;
 * the skeleton and the shell do not.
 *
 * The error screens render an h1 too, so this also fails when one of them is
 * shown (TL-03): a check that something is NOT shown would otherwise pass on a
 * page that never rendered. The not-found screen's h1 (UI-25) fails it too, as
 * that screen always did (it had no h1). Only those: No access is a screen a
 * spec may expect after this (cross-specialty.spec.ts).
 */
export async function pageShown(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: ERROR_SCREEN })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: NOT_FOUND_SCREEN })).toHaveCount(0);
}

/**
 * A table row identified by text that is unique on the screen. Every queue in
 * this app is keyed on the UHID, which is the one value guaranteed unique per
 * patient — use it rather than a name.
 */
export function rowFor(page: Page, uniqueText: string): Locator {
  return page.getByRole("row").filter({ hasText: uniqueText });
}

/* ── Session ─────────────────────────────────────────────────────────────── */

/** The sign-in page's heading, at every width and in either sign-in mode. */
export const LOGIN_HEADING = "Welcome back";

/**
 * Open the role chips on /login (demo mode) until one's dropdown lists a demo
 * login whose accessible name ("<name>, <role label>") matches `name`, and
 * return the matching login buttons there (call `.first()` to click one). The
 * chips whose role label the pattern names (", Doctor") are tried first, then
 * every other chip (a pattern naming a person). Returns an empty locator when
 * no chip lists a match, so `toHaveCount(0)` reads as "no such login offered".
 */
export async function profileButtons(scope: Page, name: RegExp): Promise<Locator> {
  const chips = scope.locator("[data-role-chip]");
  const total = await chips.count();
  const order: number[] = [];
  const rest: number[] = [];
  for (let i = 0; i < total; i++) {
    const label = (await chips.nth(i).getAttribute("data-role-label")) ?? "";
    (name.test(`x, ${label}`) ? order : rest).push(i);
  }
  for (const i of [...order, ...rest]) {
    const chip = chips.nth(i);
    if ((await chip.getAttribute("aria-expanded")) !== "true") await chip.click();
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    const hits = scope.locator("[data-profile]").and(scope.getByRole("button", { name }));
    if ((await hits.count()) > 0) return hits;
  }
  // Nothing matched: close any open list and hand back a locator that finds nothing.
  if (total > 0) await scope.keyboard.press("Escape");
  return scope.locator("[data-profile]").and(scope.getByRole("button", { name }));
}

/** On /login (demo mode): open the right role chip and click the first demo login matching `name`. */
export async function pickProfile(scope: Page, name: RegExp): Promise<void> {
  await (await profileButtons(scope, name)).first().click();
}

/** Sign in from /login by clicking a user, the way a presenter does. */
export async function loginAs(page: Page, roleLabel: RegExp, landsOn: RegExp) {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: LOGIN_HEADING })).toBeVisible();
  await pickProfile(page, roleLabel);
  await page.waitForURL(landsOn);
}

/**
 * Switch role from the header menu — the demo never round-trips through /login
 * after the first sign-in. The switcher is the one `aria-haspopup="listbox"`
 * control in the app header, and its entries are real `role="option"` items.
 */
export async function switchRole(page: Page, roleLabel: RegExp, landsOn: RegExp) {
  const switcher = page.locator('[data-app-header] button[aria-haspopup="listbox"]');
  await switcher.click();
  // Several logins share a role; the first (the role's original login) is taken.
  await page.getByRole("option", { name: roleLabel }).first().click();
  await page.waitForURL(landsOn);
  await expect(switcher).toContainText(roleLabel);
}
