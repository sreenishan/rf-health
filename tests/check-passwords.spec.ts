import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { expect, test } from "@playwright/test";
import {
  CHECK_EXIT,
  NOTHING_GIVEN,
  NOT_A_TERMINAL,
  askHidden,
  checkReport,
  givenPassword,
  passwordSource,
} from "../scripts/check-passwords-rules";
import { TSX_LOADER, expectExited, runScript, secretsOf, standInDatabase } from "./support/scripts";

/**
 * The owner's password check (scripts/check-passwords.ts; SEC-16, SEC-05,
 * SEC-06): its exit code gates a deployment, so it may be 0 only when it
 * checked and found no login, and 1 only when it checked and found one.
 *
 * - The input closing before a password is given is "nothing checked" (2),
 *   never 0.
 * - Where input is not a terminal (Git Bash's mintty, CI, a closed input) it
 *   does not prompt at all: typing there could be shown. It points to
 *   HMS_CHECK_PASSWORD and exits 2.
 * - A failure to start (modules, DATABASE_URL) is 4, never 1; a failed
 *   connection or query is 3.
 *
 * Pure rules, plus the script started against a stand-in listener on
 * 127.0.0.1, with the npm script's Node flags but tsx as a loader in one
 * process rather than the tsx CLI (tests/support/scripts.ts says why). No
 * page, no server, no real database; every value is a dummy.
 */

test("exit codes: one meaning each, and only 0 and 1 mean the logins were checked", () => {
  expect(CHECK_EXIT).toEqual({ noneMatch: 0, matched: 1, nothingChecked: 2, queryFailed: 3, setupFailed: 4 });
  expect(new Set(Object.values(CHECK_EXIT)).size).toBe(Object.keys(CHECK_EXIT).length);
});

test("the password comes from HMS_CHECK_PASSWORD, or a prompt only at a terminal", () => {
  expect(passwordSource("dummy-value", false)).toEqual({ kind: "environment", password: "dummy-value" });
  expect(passwordSource("dummy-value", true)).toEqual({ kind: "environment", password: "dummy-value" });
  expect(passwordSource(undefined, true)).toEqual({ kind: "prompt" });
  expect(passwordSource("", true), "an empty variable is not a password").toEqual({ kind: "prompt" });
  // Not a terminal, nothing in the environment: refused before anything is asked.
  for (const unset of [undefined, ""]) {
    const refused = passwordSource(unset, false);
    expect(refused).toEqual({ kind: "refused", exit: CHECK_EXIT.nothingChecked, message: NOT_A_TERMINAL });
  }
  expect(NOT_A_TERMINAL).toContain("HMS_CHECK_PASSWORD");
  expect(NOT_A_TERMINAL).toMatch(/Nothing checked\.$/);
});

test("no answer, or the input closing first, checks nothing and exits 2", () => {
  expect(givenPassword(null)).toEqual({ check: false, exit: CHECK_EXIT.nothingChecked, message: NOTHING_GIVEN });
  expect(givenPassword("")).toEqual({ check: false, exit: CHECK_EXIT.nothingChecked, message: NOTHING_GIVEN });
  expect(NOTHING_GIVEN).toBe("No password given. Nothing checked.");
  expect(givenPassword("dummy-value")).toEqual({ check: true, password: "dummy-value" });
});

/** The promise's value, or "no answer" if it has not settled within `ms`. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | "no answer"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"no answer">((resolve) => (timer = setTimeout(() => resolve("no answer"), ms)));
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

test("the prompt answers null when its input closes before a password is given, never leaving the question open", async () => {
  // Closed with nothing typed (Ctrl+D, or a closed pipe): before SEC-16 this never
  // answered, and the process ran out of work and exited 0.
  const closed = new PassThrough();
  const shown = new PassThrough();
  const asked = askHidden("Password to look for (not shown): ", closed, shown);
  closed.end();
  expect(await within(asked, 2_000)).toBeNull();

  // Typed and entered: the answer, not echoed back.
  const typed = new PassThrough();
  const screen = new PassThrough();
  let printed = "";
  screen.on("data", (d: Buffer) => (printed += d));
  const answer = askHidden("Password to look for (not shown): ", typed, screen);
  typed.write("dummy-typed-value\n");
  expect(await within(answer, 2_000)).toBe("dummy-typed-value");
  expect(printed).not.toContain("dummy-typed-value");
});

test("the report: counts, then each match by username, role and status; 0 only with the ': 0.' line", () => {
  const none = checkReport(12, 10, []);
  expect(none.exit).toBe(CHECK_EXIT.noneMatch);
  expect(none.lines).toEqual(["Logins: 12 (10 with a password, 2 without).", "Logins that still sign in with this password: 0."]);

  const some = checkReport(12, 10, [
    { username: "admin", role: "admin", active: true },
    { username: "pharmacy2", role: "pharmacy", active: false },
  ]);
  expect(some.exit).toBe(CHECK_EXIT.matched);
  expect(some.lines).toEqual([
    "Logins: 12 (10 with a password, 2 without).",
    "Logins that still sign in with this password: 2.",
    "  admin  admin  active",
    "  pharmacy2  pharmacy  disabled",
    "Set a new password for each in Masters, Users & Roles (the user must then change it at the next sign-in).",
  ]);
});

test.describe("the script itself, against a stand-in database", () => {
  test.describe.configure({ mode: "serial", timeout: 120_000 });

  let db: Awaited<ReturnType<typeof standInDatabase>>;
  let dir = "";
  let url = "";
  const envFile = () => `--env-file=${path.join(dir, ".env.prod.local")}`;

  test.beforeAll(async () => {
    db = await standInDatabase();
    url = `postgresql://postgres.dummyreferenceaaa1111:Dummy-Check-Secret-2290@127.0.0.1:${db.port}/postgres`;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hms-check-passwords-"));
    fs.writeFileSync(path.join(dir, ".env.prod.local"), `DATABASE_URL=${url}\n`);
  });

  test.afterAll(async () => {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function expectClean(out: string) {
    for (const secret of [...secretsOf(url), "dummy-check-value"]) expect(out.includes(secret), "the output holds a URL part or the password").toBe(false);
  }

  test("input closed and no HMS_CHECK_PASSWORD: no prompt, exit 2, nothing checked, nothing connected", async () => {
    const before = db.offered();
    const r = await runScript([TSX_LOADER, "--conditions=react-server", envFile(), "scripts/check-passwords.ts"]);
    expectExited(r);
    expect(r.out).toContain(`database: project ref …1111, port ${db.port}`);
    expect(r.out).toContain(NOT_A_TERMINAL);
    expect(r.out).not.toContain("Password to look for");
    expect(r.out).not.toContain("Logins that still sign in");
    expect(r.status, r.out).toBe(CHECK_EXIT.nothingChecked);
    expect(db.offered() - before).toBe(0);
    expectClean(r.out);
  });

  test("started without --conditions=react-server: its modules do not load, exit 4 (never 1), nothing connected", async () => {
    const before = db.offered();
    const r = await runScript([TSX_LOADER, envFile(), "scripts/check-passwords.ts"], { HMS_CHECK_PASSWORD: "dummy-check-value" });
    expectExited(r);
    expect(r.out).toContain("The check could not start:");
    // The cause is the missing condition, not tsx: the TypeScript and the @/ paths
    // loaded, and server-only's default (non react-server) entry threw.
    expect(r.out).toContain("It should only be used from a Server Component.");
    expect(r.out).toContain("Nothing checked.");
    expect(r.status, r.out).toBe(CHECK_EXIT.setupFailed);
    expect(db.offered() - before).toBe(0);
    expectClean(r.out);
  });

  test("no DATABASE_URL anywhere: exit 4, nothing connected", async () => {
    const before = db.offered();
    const r = await runScript([TSX_LOADER, "--conditions=react-server", "scripts/check-passwords.ts"], { HMS_CHECK_PASSWORD: "dummy-check-value" });
    expectExited(r);
    expect(r.out).toContain("DATABASE_URL is not set. Nothing checked.");
    expect(r.status, r.out).toBe(CHECK_EXIT.setupFailed);
    expect(db.offered() - before).toBe(0);
  });

  test("the connection fails: exit 3, one line, no URL and no password", async () => {
    const before = db.offered();
    const r = await runScript([TSX_LOADER, "--conditions=react-server", envFile(), "scripts/check-passwords.ts"], { HMS_CHECK_PASSWORD: "dummy-check-value" });
    expectExited(r);
    expect(r.status, r.out).toBe(CHECK_EXIT.queryFailed);
    expect(db.offered() - before, "it reached the connection").toBeGreaterThan(0);
    expect(r.out).not.toContain("Logins that still sign in");
    expectClean(r.out);
  });
});
