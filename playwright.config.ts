import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * End-to-end harness for the RF Hospital HMS demo.
 *
 * Nothing here ever downloads a browser; `npx playwright install` is neither
 * needed nor permitted. The config uses a Chromium that is already on disk,
 * found in this order:
 *
 *   1. PW_CHROMIUM_PATH, if set (explicit override).
 *   2. The pre-installed build in the Linux container this harness was written
 *      in (1194 / Chromium 141, older than @playwright/test would fetch).
 *   3. The newest Playwright *headless shell* in the local browser store
 *      (%LOCALAPPDATA%\ms-playwright on Windows, ~/.cache/ms-playwright on
 *      Linux, ~/Library/Caches/ms-playwright on macOS, or
 *      PLAYWRIGHT_BROWSERS_PATH). The headless shell is preferred because the
 *      full Chromium build in the store has been seen broken on Windows
 *      ("side-by-side configuration is incorrect").
 *
 * If none exists, executablePath is left unset and Playwright reports its usual
 * "browser not installed" error.
 */
function findChromium(): string | undefined {
  if (process.env.PW_CHROMIUM_PATH) return process.env.PW_CHROMIUM_PATH;

  const candidates = ["/opt/pw-browsers/chromium-1194/chrome-linux/chrome"];

  const store =
    process.env.PLAYWRIGHT_BROWSERS_PATH ??
    (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "ms-playwright")
      : process.platform === "darwin"
        ? path.join(os.homedir(), "Library", "Caches", "ms-playwright")
        : path.join(os.homedir(), ".cache", "ms-playwright"));

  const shellBinary =
    process.platform === "win32"
      ? path.join("chrome-headless-shell-win64", "chrome-headless-shell.exe")
      : process.platform === "darwin"
        ? path.join("chrome-mac", "headless_shell")
        : path.join("chrome-linux", "headless_shell");

  if (fs.existsSync(store)) {
    const shells = fs
      .readdirSync(store)
      .filter((d) => /^chromium_headless_shell-\d+$/.test(d))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
    for (const dir of shells) candidates.push(path.join(store, dir, shellBinary));
  }

  return candidates.find((p) => fs.existsSync(p));
}

const CHROMIUM_PATH = findChromium();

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
    baseURL: process.env.HMS_URL ?? "http://localhost:3000",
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
