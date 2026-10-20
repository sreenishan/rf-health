import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { expect } from "@playwright/test";

/**
 * Running the repository's database scripts from a spec, against stand-ins
 * only: a listener on 127.0.0.1 that counts the connections it is offered and
 * ends each one, so no script ever reaches a real database.
 *
 * The npm scripts start the tsx CLI (`tsx --conditions=react-server
 * --env-file=... scripts/x.ts`), which runs the script in a second Node
 * process and relays its exit code. The specs run the same script with the
 * same Node flags in ONE process, with tsx as a loader:
 * `node --import=tsx --conditions=react-server --env-file=... scripts/x.ts`.
 * In a full suite run on Windows the CLI's parent once did not exit within a
 * minute after the script had printed its message and exited, so the test saw
 * no exit code at all. One process leaves nothing to relay. That the CLI
 * itself hands the flags to the script and its exit code back is checked
 * once, with a probe (database-target.spec.ts).
 */

export const REPO = path.resolve(__dirname, "..", "..");
/** tsx as a loader in the Node process that runs the script (tsx 4: ESM and CommonJS alike). */
export const TSX_LOADER = "--import=tsx";
/** The tsx CLI, as the npm scripts start it. Only the probe of the CLI itself uses it. */
export const TSX_CLI = path.join(REPO, "node_modules", "tsx", "dist", "cli.mjs");

/** How long a script may run before the test stops it. */
const LIMIT_MS = 60_000;

/** `status` is null when the process did not exit by itself; `timedOut` when the test stopped it after LIMIT_MS. */
export type ScriptRun = { status: number | null; out: string; timedOut: boolean };

/**
 * Starts `node <args>` in the repository with the test runner's environment
 * minus anything that could name a database or a password (DATABASE_URL,
 * DATABASE_CA_CERT, HMS_CHECK_PASSWORD, PG*, npm_*), plus `env`. stdin is
 * closed. Waits for it to exit; after a minute it is stopped and the result
 * says so (`timedOut`).
 */
export function runScript(args: string[], env: Record<string, string> = {}): Promise<ScriptRun> {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || k === "DATABASE_URL" || k === "DATABASE_CA_CERT" || k === "HMS_CHECK_PASSWORD" || k.startsWith("npm_") || k.startsWith("PG")) continue;
    base[k] = v;
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: REPO, env: { ...base, ...env } as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let timedOut = false;
    child.stdout.on("data", (d: Buffer) => (out += d));
    child.stderr.on("data", (d: Buffer) => (out += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, LIMIT_MS);
    child.on("error", reject);
    child.on("close", (status: number | null) => {
      clearTimeout(timer);
      resolve({ status, out, timedOut });
    });
  });
}

/** Fails the test plainly when the script had to be stopped, instead of on a bare null exit code. */
export function expectExited(r: ScriptRun): void {
  expect(r.timedOut, `the script did not exit within ${LIMIT_MS / 1000} s; it printed:\n${r.out}`).toBe(false);
}

/** A stand-in database: a port on 127.0.0.1 that counts the connections offered to it and ends each at once. */
export async function standInDatabase(): Promise<{ port: number; offered: () => number; close: () => Promise<void> }> {
  let offered = 0;
  const server = net.createServer((socket) => {
    offered += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    offered: () => offered,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Every part of a URL that must never be printed: the whole URL, its password (raw and decoded), user name and host. */
export function secretsOf(url: string): string[] {
  const u = new URL(url);
  return [url, u.password, decodeURIComponent(u.password), u.username, decodeURIComponent(u.username), u.host, u.hostname].filter(Boolean);
}
