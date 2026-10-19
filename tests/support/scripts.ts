import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";

/**
 * Running the repository's database scripts from a spec, against stand-ins
 * only: a listener on 127.0.0.1 that counts the connections it is offered and
 * ends each one, so no script ever reaches a real database.
 */

export const REPO = path.resolve(__dirname, "..", "..");
/** tsx, as the npm scripts start it. */
export const TSX = path.join(REPO, "node_modules", "tsx", "dist", "cli.mjs");

export type ScriptRun = { status: number | null; out: string };

/**
 * Starts `node <args>` in the repository with the test runner's environment
 * minus anything that could name a database or a password (DATABASE_URL,
 * DATABASE_CA_CERT, HMS_CHECK_PASSWORD, PG*, npm_*), plus `env`. stdin is
 * closed. Waits for it to exit (at most a minute).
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
    child.stdout.on("data", (d: Buffer) => (out += d));
    child.stderr.on("data", (d: Buffer) => (out += d));
    const timer = setTimeout(() => child.kill(), 60_000);
    child.on("error", reject);
    child.on("close", (status: number | null) => {
      clearTimeout(timer);
      resolve({ status, out });
    });
  });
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
