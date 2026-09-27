// Drive the running RF Health HMS in a real browser: sign in as a role, visit
// pages, and for each one report status, horizontal overflow and console
// errors, and save a full-page screenshot.
//
//   node .claude/skills/run-hms/drive.cjs <outDir> <width>x<height> <Role> <path> [<path> ...]
//   node .claude/skills/run-hms/drive.cjs shots 1440x900 Administrator /dashboard /patients
//
// Role is the label shown on /login: "Front Desk", "Doctor", "Nurse", "Billing",
// "Laboratory", "Radiology", "Pharmacy", "Insurance Desk", "Medical Records",
// "Administrator". Run from the repo root (it resolves @playwright/test there).
// From Git Bash, paths like /patients get rewritten to C:/Program Files/Git/...;
// run it from PowerShell, or prefix the command with MSYS_NO_PATHCONV=1.
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require(require.resolve("@playwright/test", { paths: [process.cwd()] }));

const BASE = process.env.HMS_URL ?? "http://localhost:3000";
const CHROMIUM =
  process.env.PW_CHROMIUM_PATH ??
  path.join(
    process.env.LOCALAPPDATA ?? "",
    "ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe"
  );

const [out, size, role, ...paths] = process.argv.slice(2);
if (!out || !size || !role || paths.length === 0) {
  console.error("usage: drive.cjs <outDir> <width>x<height> <Role> <path> [...]");
  process.exit(2);
}
const [width, height] = size.split("x").map(Number);
fs.mkdirSync(out, { recursive: true });

(async () => {
  const browser = await chromium.launch({ executablePath: CHROMIUM });
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  await page.goto(`${BASE}/login`);
  await page.getByRole("button", { name: new RegExp(`, ${role}$`) }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 90_000 });

  for (const p of paths) {
    const res = await page.goto(BASE + p, { timeout: 120_000 });
    await page.waitForLoadState("networkidle");
    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    const file = `${p.replace(/[^a-z0-9]+/gi, "_") || "root"}-${width}.png`;
    await page.screenshot({ path: path.join(out, file), fullPage: true });
    console.log(res.status(), p, m.sw > m.cw + 1 ? `OVERFLOW ${m.sw}>${m.cw}` : "ok", "->", file);
  }
  if (errors.length) console.log("CONSOLE ERRORS:\n  " + [...new Set(errors)].join("\n  "));
  await browser.close();
})();
