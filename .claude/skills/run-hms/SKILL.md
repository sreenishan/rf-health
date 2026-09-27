---
name: run-hms
description: Launch, sign in to, drive and test the RF Health HMS demo (Next.js + SQLite) on this Windows machine. Use when asked to run, start, screenshot, demo or verify the app, run its Playwright tests, or reset its demo data.
---

# Run the RF Health HMS demo

Verified on Windows 11, Node 24.19, npm 11. Everything below is what actually
worked on this machine; follow it as written.

## 1. Install

```bash
npm install
```

- `better-sqlite3` must be **^12** (already pinned in `package.json`). v11 has no
  prebuilt binary for Node 24 and there is no Visual Studio to compile one, so
  `npm install` fails with `gyp ERR! Could not find any Visual Studio`.
- npm prints `allow-scripts ... not yet covered` warnings. Harmless: the
  better-sqlite3 binary still lands in `node_modules/better-sqlite3/build/Release/`.
- No `.env`, API keys or internet needed at runtime. Inter is self-hosted.

## 2. Start the server (pick one, never both)

Both use **port 3000** and the **same `.next` folder**; stop one before starting
the other.

| Purpose | Command | Browser-pane config (`.claude/launch.json`) |
|---|---|---|
| Editing code | `npm run dev` | `hms-dev` |
| Demo / testing / screenshots | `npm run demo` (build + start), or `npm run build` then `npm start` | `hms-prod` (runs `npm start`; build first) |

- **Dev mode** compiles each route on first visit (15 to 20 s) and its memory
  grows with every route compiled. After roughly 50 routes it hits the heap
  limit, restarts, or dies with `JavaScript heap out of memory`. Restart it
  (`preview_start hms-dev`). Never use `import * as Icons from "lucide-react"`
  (it bundles the whole icon set into every route); use `src/components/nav-icons.ts`.
- **Production** serves every page in about 100 to 300 ms. It does **not** pick
  up code changes; rebuild after editing.
- The SQLite file `data/demo.db` is created and seeded on first request.

## 3. Sign in and drive it

- `/login` in demo mode (the default) lists ten users: click one. Password
  sign-in also works: usernames are first names (`sujatha`, `ramesh`, `mary`,
  `ravi` ...) or `admin`, and the password is `DEMO_PASSWORD` in
  `src/lib/seed/credentials.ts`. Sessions are rows in the `session` table,
  cookie `hms_session`.
- Roles are enforced: a role opens only its own menu's screens (others show
  "No access to this screen") and actions outside its role are refused with a
  toast. Sign in as **Administrator** to reach everything. Demo mode is
  switched under Masters, Security; if it gets switched off and you are locked
  out, delete `data/demo.db*` and restart.
- Landing screens: Front Desk `/opd`, Doctor `/doctor`, Nurse `/nurse`, Billing
  `/billing`, Administrator `/dashboard`, everyone else `/` (then `/patients`).
- Switch role from the header user menu
  (`[data-app-header] button[aria-haspopup="listbox"]`, options are `role="option"`).
- Screenshot / overflow driver bundled with this skill:

  ```powershell
  node .claude/skills/run-hms/drive.cjs shots 1440x900 Administrator /dashboard /patients /opd
  node .claude/skills/run-hms/drive.cjs shots 390x844 "Front Desk" /opd
  ```

  Run it from **PowerShell** (Git Bash rewrites `/patients` into a Windows path).
  It prints status, `OVERFLOW` if the page scrolls sideways, and console errors.
  Look at the screenshots; a blank frame means the page did not load.

## 4. Chromium for Playwright

Nothing to set. `playwright.config.ts` finds a browser on its own: the newest
**headless shell** in `%LOCALAPPDATA%\ms-playwright` (here
`chromium_headless_shell-1234`). The full Chromium in `chromium-1234` is broken
on this machine ("side-by-side configuration is incorrect"), which is why the
headless shell is preferred. `PW_CHROMIUM_PATH` still overrides it if ever needed.

Never run `npx playwright install`; the config forbids downloading browsers.

## 5. Tests (a server must already be running; prefer production)

```powershell
npx playwright test tests/smoke.spec.ts     # 10 users on /login. Read-only, ~5 s
npx playwright test tests/layout.spec.ts    # every route x desktop + phone. Read-only, ~5 min
npx playwright test tests/demo-journey.spec.ts  # full walkthrough. WRITES data, ~20 s on prod
npx playwright test tests/auth.spec.ts      # sign-in, access, demo mode. Restores demo mode
npx playwright test tests/corrections.spec.ts  # edits, reschedule, addendum, void. WRITES data
```

- `layout.spec.ts` fails on: HTTP errors, horizontal page overflow, console or
  page errors, and any em dash in user-visible text. It finds record IDs by
  following links, so it survives demo resets.
- `demo-journey.spec.ts` adds a patient, admission and bill. **Reset the demo
  afterwards** (next section).
- The PowerShell tool shows a `NativeCommandError` for Node's `NO_COLOR` warning;
  it is noise, not a failure. Read the pass/fail summary line.

## 6. Reset the demo data

- UI: sign in as Administrator, header **Reset Demo**, then **Yes, reset**. A
  toast confirms. This is the normal way.
- Offline alternative: stop the server, delete `data/demo.db*`, start again.
- After seed data changes (anything in `src/lib/seed/`), a reset is required for
  the database to reflect them.

## 7. Inspect the database

Use a script file (not `node -e`: the shell mangles quotes), resolving the
module from the repo:

```js
const D = require(require.resolve("better-sqlite3", { paths: [process.cwd()] }));
const db = new D("data/demo.db", { readonly: true });
console.log(db.prepare("select status, count(*) n from encounter group by status").all());
```

Timestamps are epoch milliseconds, local time (IST).
