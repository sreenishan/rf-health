import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  databaseIdentity,
  envFileDatabaseUrl,
  envFilesOf,
  isProductionRun,
  targetDecision,
} from "../scripts/database-target.mjs";
import { CHECK_EXIT } from "../scripts/check-passwords-rules";
import { TSX_CLI, TSX_LOADER, expectExited, runScript, secretsOf, standInDatabase } from "./support/scripts";

/**
 * Which database a script acts on (SEC-03), as pure rules plus the scripts
 * themselves started against stand-ins. No page, no server, no real database:
 * every URL here is a dummy naming a listener on 127.0.0.1 that this spec
 * opens itself and that only counts the connections it is offered.
 *
 * - The identity line names the project reference's last four characters and
 *   the port, never the URL, the host, the user name or the password.
 * - Node's --env-file never overrides a DATABASE_URL already in the shell, so
 *   a production run (.env.prod.local, an npm script ending in :prod) whose
 *   DATABASE_URL is not the env file's is refused before it connects.
 * - A dev run is never refused: it says where its DATABASE_URL came from.
 */

const FILE_SECRET = "Dummy-File-Secret-4417";
const SHELL_SECRET = "Dummy-Shell-Secret-7302";
const supabaseLike = (ref: string, secret: string, port: number | string) =>
  `postgresql://postgres.${ref}:${secret}@127.0.0.1:${port}/postgres`;

function expectNoneOf(text: string, url: string, label: string) {
  for (const secret of secretsOf(url)) expect(text.includes(secret), `${label} holds part of the URL`).toBe(false);
}

test("the identity line names the project reference's last four characters and the port, nothing else", () => {
  const cases: [string, string][] = [
    [supabaseLike("dummyreferenceaaa1111", FILE_SECRET, 6543), "project ref …1111, port 6543"],
    ["postgres://postgres.dummyreferencebbb2222:p%40ss%3Aw%2Frd@aws-0-ap-south-1.pooler.example.com:5432/postgres", "project ref …2222, port 5432"],
    ["postgresql://postgres.dummyreferenceccc3333:Another-Secret-55@db.example.com/postgres", "project ref …3333, port 5432"],
    ["postgres://localuser:Local-Secret-99@localhost:5433/hms", "project ref (none), port 5433"],
  ];
  for (const [url, identity] of cases) {
    expect(databaseIdentity(url)).toBe(identity);
    expectNoneOf(databaseIdentity(url), url, identity);
  }
  expect(databaseIdentity(undefined)).toBe("DATABASE_URL is not set");
  expect(databaseIdentity("")).toBe("DATABASE_URL is not set");
  const notAUrl = "host=db.example.com password=Not-A-Url-Secret-12";
  expect(databaseIdentity(notAUrl)).toBe("DATABASE_URL is not a valid URL (not shown)");

  // An unencoded '/', '#' or '?' after a password's leading digits would make
  // `user:digits` parse as host:port: never shown, so the digits never print.
  const misparsed: [string, string][] = [
    ["postgresql://postgres.dummyrefxxxxxxxx1111:12345/abc@aws-0.pooler.example.com:6543/postgres", "12345"],
    ["postgresql://postgres.dummyrefxxxxxxxx1111:4417#Rest@aws-0.pooler.example.com:6543/postgres", "4417"],
    ["postgresql://postgres.dummyrefxxxxxxxx1111:4418?Rest@aws-0.pooler.example.com:6543/postgres", "4418"],
    ["postgresql://u.dummyrefxxxxxxxx2222:ab@h2:999/cd@aws-0.pooler.example.com:6543/postgres", "999"],
  ];
  for (const [url, digits] of misparsed) {
    const identity = databaseIdentity(url);
    expect(identity, url).toBe("DATABASE_URL is not a valid URL (not shown)");
    expect(identity).not.toContain(digits);
    expectNoneOf(identity, url, identity);
  }
});

test("the env files are read off Node's own flags, as node and tsx both pass them", () => {
  // tsx starts Node with its loader first, then the flags as the npm script gave them.
  const tsx = ["--require", "C:\\repo\\node_modules\\tsx\\dist\\preflight.cjs", "--import", "file:///C:/repo/node_modules/tsx/dist/loader.mjs", "--conditions=react-server", "--env-file=.env.prod.local"];
  expect(envFilesOf(tsx)).toEqual([{ name: ".env.prod.local", optional: false }]);
  // tsx as a loader in the one Node process, as the script tests below start them.
  expect(envFilesOf(["--import=tsx", "--conditions=react-server", "--env-file=.env.prod.local"])).toEqual([{ name: ".env.prod.local", optional: false }]);
  expect(envFilesOf(["--env-file", ".env.local"])).toEqual([{ name: ".env.local", optional: false }]);
  expect(envFilesOf(["--env-file=.env.local", "--env-file-if-exists=.env.extra"])).toEqual([
    { name: ".env.local", optional: false },
    { name: ".env.extra", optional: true },
  ]);
  expect(envFilesOf(["--conditions=react-server", "--inspect"])).toEqual([]);
});

test("DATABASE_URL is read from an env file as Node reads it", () => {
  const url = supabaseLike("dummyreferenceaaa1111", FILE_SECRET, 6543);
  expect(envFileDatabaseUrl(`DATABASE_URL=${url}\n`)).toBe(url);
  expect(envFileDatabaseUrl(`# production\r\nDATABASE_URL="${url}"\r\nOTHER=1\r\n`)).toBe(url);
  expect(envFileDatabaseUrl(`export DATABASE_URL='${url}'`)).toBe(url);
  expect(envFileDatabaseUrl(`DATABASE_URL=first\nDATABASE_URL=${url}`), "the last line wins, as in Node").toBe(url);
  expect(envFileDatabaseUrl("HMS_ALLOW_RESET=1\n")).toBeUndefined();
});

test("a production run: .env.prod.local, an npm script ending in :prod, or the script's own word", () => {
  expect(isProductionRun({ envFiles: [".env.prod.local"] })).toBe(true);
  expect(isProductionRun({ envFiles: ["C:\\work\\rf-health\\.env.prod.old.local"] })).toBe(true);
  expect(isProductionRun({ envFiles: [".env.local"], lifecycleEvent: "db:migrate:prod" })).toBe(true);
  expect(isProductionRun({ envFiles: [".env.local"], explicit: true })).toBe(true);
  expect(isProductionRun({ envFiles: [".env.local"], lifecycleEvent: "db:migrate" })).toBe(false);
  expect(isProductionRun({ envFiles: [] })).toBe(false);
});

test("a production run is refused when the shell's DATABASE_URL is not the env file's; the decision never holds a URL", () => {
  const fileUrl = supabaseLike("dummyreferenceaaa1111", FILE_SECRET, 6543);
  const shellUrl = supabaseLike("dummyreferencebbb2222", SHELL_SECRET, 6543);
  const files = [{ name: ".env.prod.local", url: fileUrl }];

  // Only the file set it (or the shell set the very same value): the file's database, named.
  const same = targetDecision({ url: fileUrl, files, production: true });
  expect(same).toEqual({ ok: true, line: "database: project ref …1111, port 6543 (DATABASE_URL from .env.prod.local)" });

  // The shell's value won: refused, both named by identity only.
  const differs = targetDecision({ url: shellUrl, files, production: true });
  expect(differs.ok).toBe(false);
  const message = differs.ok ? "" : differs.message;
  expect(message).toContain("Refusing to run: DATABASE_URL in this shell (project ref …2222, port 6543) is not the one in .env.prod.local (project ref …1111, port 6543)");
  expect(message).toContain("Nothing was run.");
  expect(message).toContain("Remove-Item Env:DATABASE_URL");
  expectNoneOf(message, fileUrl, "the refusal");
  expectNoneOf(message, shellUrl, "the refusal");

  // The same password on another port is another value: refused too.
  expect(targetDecision({ url: supabaseLike("dummyreferenceaaa1111", FILE_SECRET, 5432), files, production: true }).ok).toBe(false);

  // A production env file that sets no DATABASE_URL, or cannot be read: refused.
  const none = targetDecision({ url: shellUrl, files: [{ name: ".env.prod.local" }], production: true });
  expect(none).toEqual({
    ok: false,
    message: "Refusing to run: .env.prod.local sets no DATABASE_URL, so the one in this shell (project ref …2222, port 6543) would be used. Nothing was run.",
  });
  expect(targetDecision({ url: undefined, files: [{ name: ".env.prod.local" }], production: true })).toEqual({
    ok: false,
    message: "Refusing to run: .env.prod.local sets no DATABASE_URL. Nothing was run.",
  });
  expect(targetDecision({ url: fileUrl, files: [{ name: ".env.prod.local", unreadable: true }], production: true }).ok).toBe(false);

  // Several files: Node lets the later one win, and so does the comparison.
  const layered = [{ name: ".env.local", url: shellUrl }, { name: ".env.prod.local", url: fileUrl }];
  expect(targetDecision({ url: fileUrl, files: layered, production: true })).toEqual({
    ok: true,
    line: "database: project ref …1111, port 6543 (DATABASE_URL from .env.prod.local)",
  });
});

test("a dev run is never refused: it says where its DATABASE_URL came from", () => {
  const fileUrl = supabaseLike("dummyreferenceaaa1111", FILE_SECRET, 6543);
  const shellUrl = supabaseLike("dummyreferencebbb2222", SHELL_SECRET, 6543);
  const files = [{ name: ".env.local", url: fileUrl }];
  expect(targetDecision({ url: fileUrl, files, production: false })).toEqual({ ok: true, line: "database: project ref …1111, port 6543 (DATABASE_URL from .env.local)" });
  expect(targetDecision({ url: shellUrl, files, production: false })).toEqual({ ok: true, line: "database: project ref …2222, port 6543 (DATABASE_URL from the shell, not .env.local)" });
  expect(targetDecision({ url: shellUrl, files: [{ name: ".env.local" }], production: false })).toEqual({
    ok: true,
    line: "database: project ref …2222, port 6543 (DATABASE_URL from the shell: .env.local sets none)",
  });
  expect(targetDecision({ url: shellUrl, files: [], production: true })).toEqual({
    ok: true,
    line: "database: project ref …2222, port 6543 (DATABASE_URL from the environment; no env file named)",
  });
  expect(targetDecision({ url: undefined, files: [], production: false })).toEqual({ ok: true, line: "database: DATABASE_URL is not set (no env file named)" });
  expect(targetDecision({ url: undefined, files: [{ name: ".env.local" }], production: false })).toEqual({
    ok: true,
    line: "database: DATABASE_URL is not set (.env.local sets none)",
  });
  for (const d of [targetDecision({ url: shellUrl, files, production: false }), targetDecision({ url: undefined, files, production: false })]) {
    expect(d.ok).toBe(true);
    if (d.ok) {
      expectNoneOf(d.line, fileUrl, "the identity line");
      expectNoneOf(d.line, shellUrl, "the identity line");
    }
  }
});

/* ── The scripts themselves, against a stand-in listener ─────────────────── */

test.describe("the :prod scripts refuse a shell DATABASE_URL before they connect", () => {
  test.describe.configure({ mode: "serial", timeout: 180_000 });

  let db: Awaited<ReturnType<typeof standInDatabase>>;
  let port = 0;
  let dir = "";
  let fileUrl = "";
  let shellUrl = "";

  test.beforeAll(async () => {
    db = await standInDatabase();
    port = db.port;
    fileUrl = supabaseLike("dummyreferenceaaa1111", FILE_SECRET, port);
    shellUrl = supabaseLike("dummyreferencebbb2222", SHELL_SECRET, port);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hms-db-target-"));
    fs.writeFileSync(path.join(dir, ".env.prod.local"), `DATABASE_URL=${fileUrl}\n`);
    fs.writeFileSync(path.join(dir, ".env.local"), `DATABASE_URL=${fileUrl}\n`);
  });

  test.afterAll(async () => {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const prodFile = () => `--env-file=${path.join(dir, ".env.prod.local")}`;
  const devFile = () => `--env-file=${path.join(dir, ".env.local")}`;

  // Each with its npm script's Node flags and arguments. The .ts ones run with
  // tsx as a loader in one Node process, not through the tsx CLI the npm
  // scripts use (tests/support/scripts.ts says why); the CLI's own hand-over of
  // the flags and the exit code is the probe test after these.
  const scripts: [string, () => string[], number][] = [
    ["db:migrate:prod", () => [TSX_LOADER, "--conditions=react-server", prodFile(), "scripts/db.ts", "migrate"], 2],
    ["db:backup:prod", () => [TSX_LOADER, "--conditions=react-server", prodFile(), "scripts/backup.ts", "backup", "prod"], 2],
    ["db:testdata:prod (dry run)", () => [TSX_LOADER, prodFile(), "--conditions=react-server", "scripts/test-data.ts", "--target=prod"], 2],
    ["db:testdata:check:prod", () => [prodFile(), "scripts/test-data-check.mjs"], 2],
    ["db:check-passwords:prod", () => [TSX_LOADER, "--conditions=react-server", prodFile(), "scripts/check-passwords.ts"], CHECK_EXIT.setupFailed],
  ];

  for (const [name, args, exit] of scripts) {
    test(`${name}: refused, nothing connected, no URL printed`, async () => {
      const before = db.offered();
      const r = await runScript(args(), { DATABASE_URL: shellUrl, HMS_CHECK_PASSWORD: "dummy-check-value" });
      expectExited(r);
      expect(r.out).toContain(`Refusing to run: DATABASE_URL in this shell (project ref …2222, port ${port}) is not the one in`);
      expect(r.status, r.out).toBe(exit);
      expect(db.offered() - before, "connections offered to the stand-in database").toBe(0);
      expectNoneOf(r.out, shellUrl, name);
      expectNoneOf(r.out, fileUrl, name);
    });
  }

  test("the tsx CLI, as the npm scripts start it, gives the script's process their flags and returns its exit code", async () => {
    // What the refusals above rest on when the npm scripts run them: the CLI starts
    // the script in a second Node process whose process.execArgv holds the npm
    // script's --conditions and --env-file, and exits with the script's code (the
    // password check's code gates a deployment). A probe that reports its flags
    // and exits 3; the one run through the CLI in these specs.
    const probe = path.join(dir, "probe.ts");
    fs.writeFileSync(probe, "const flags: string[] = process.execArgv;\nconsole.log(JSON.stringify(flags));\nprocess.exit(3);\n");
    const r = await runScript([TSX_CLI, "--conditions=react-server", prodFile(), probe]);
    expectExited(r);
    expect(r.status, r.out).toBe(3);
    const flags = JSON.parse(r.out.trim().split("\n").pop() ?? "[]") as string[];
    expect(flags, "the script ran under tsx's loader").toEqual(expect.arrayContaining(["--import", "--conditions=react-server"]));
    expect(envFilesOf(flags)).toEqual([{ name: path.join(dir, ".env.prod.local"), optional: false }]);
  });

  test("the same script with the shell clear names the env file's database, then connects", async () => {
    const before = db.offered();
    const r = await runScript([prodFile(), "scripts/test-data-check.mjs"], {});
    expectExited(r);
    expect(r.out).toContain(`database: project ref …1111, port ${port} (DATABASE_URL from ${path.join(dir, ".env.prod.local")})`);
    expect(r.status).not.toBe(0);
    expect(db.offered() - before, "it went on to connect").toBeGreaterThan(0);
    expectNoneOf(r.out, fileUrl, "the output");
  });

  test("a dev run with a shell value is not refused: it says the shell's database is used, then connects", async () => {
    const before = db.offered();
    const r = await runScript([devFile(), "scripts/test-data-check.mjs"], { DATABASE_URL: shellUrl });
    expectExited(r);
    expect(r.out).toContain(`database: project ref …2222, port ${port} (DATABASE_URL from the shell, not ${path.join(dir, ".env.local")})`);
    expect(r.out).not.toContain("Refusing to run");
    expect(db.offered() - before, "it went on to connect").toBeGreaterThan(0);
    expectNoneOf(r.out, shellUrl, "the output");
  });
});
