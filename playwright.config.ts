import { defineConfig } from "@playwright/test";

/**
 * End-to-end harness for the RF Hospital HMS demo.
 *
 * Chromium is PRE-INSTALLED on this machine and its build (1194 / Chromium 141)
 * is older than the revision `@playwright/test` would download for itself, so
 * `launchOptions.executablePath` pins the binary that is actually on disk.
 * Nothing here ever downloads a browser — `npx playwright install` is neither
 * needed nor permitted.
 *
 * Override with PW_CHROMIUM_PATH if the image ever ships a different build.
 */
const CHROMIUM_PATH =
  process.env.PW_CHROMIUM_PATH ?? "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";

export default defineConfig({
  testDir: "./tests",

  /**
   * The journey is one continuous mutation chain against a single SQLite file.
   * Parallelism would interleave writes and race the OPD queue, so: one worker,
   * one browser, in order.
   */
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,

  /* A full §5 walkthrough is ~40 server-action round trips through `next dev`,
     which compiles routes on first hit. Generous, but not unbounded. */
  timeout: 5 * 60_000,
  expect: { timeout: 20_000 },

  reporter: [["list"]],

  /* Traces and failure screenshots land here, inside the paths this harness
     owns, so they never litter the application tree. */
  outputDir: "tests/.artifacts",

  use: {
    baseURL: "http://localhost:3000",
    browserName: "chromium",
    headless: true,
    launchOptions: { executablePath: CHROMIUM_PATH },

    /* The app is designed for a 1440px laptop (docs/CONVENTIONS.md). */
    viewport: { width: 1440, height: 900 },

    /* Server actions do a full navigation on submit; give the dev server room
       to compile a route the first time it is visited. */
    actionTimeout: 30_000,
    navigationTimeout: 60_000,

    /* So a snag can be diagnosed without re-running a chain that mutates data. */
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "off",
  },

  /**
   * A dev server is expected to be running already. `reuseExistingServer: true`
   * means Playwright attaches to it instead of starting a second one; the
   * command is only a fallback for a bare checkout.
   */
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000/login",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
