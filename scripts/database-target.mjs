/**
 * Which database a script is about to act on (SEC-03).
 *
 * Node's --env-file never overrides a variable that is already in the
 * environment, and tsx passes the flag on unchanged. So a DATABASE_URL left
 * in the shell silently wins over the file an npm script names, which for
 * every :prod script is .env.prod.local: a check could report on the wrong
 * database, or a migration or backup could act on it.
 *
 * Every database script calls checkDatabaseTarget() before it connects:
 *
 * - It prints the database's identity: the last four characters of the
 *   Supabase project reference and the port. Never the URL, the host, the
 *   user name or the password.
 * - On a production run (an env file whose name says prod, an npm script
 *   ending in :prod, or the script saying so), it refuses to run, before any
 *   connection is opened, when DATABASE_URL is not the value in the env file
 *   the script was started with. It refuses too when that file sets no
 *   DATABASE_URL or cannot be read.
 * - A dev run is never refused: it only says where its DATABASE_URL came
 *   from.
 *
 * The rules are pure functions of their inputs (envFilesOf,
 * envFileDatabaseUrl, databaseIdentity, isProductionRun, targetDecision),
 * unit tested in tests/database-target.spec.ts with dummy values. Plain
 * JavaScript, so `node` runs it as well as `tsx`.
 */
import fs from "node:fs";
import path from "node:path";
import util from "node:util";

/**
 * The env files Node was started with, in the order given, from its own flags
 * (process.execArgv). tsx passes `--env-file` through to Node, so it is there
 * for `tsx` and for `node` alike. `--env-file-if-exists` files are marked
 * optional: Node skips them when they are missing.
 *
 * @param {readonly string[]} execArgv
 * @returns {{ name: string, optional: boolean }[]}
 */
export function envFilesOf(execArgv) {
  /** @type {{ name: string, optional: boolean }[]} */
  const files = [];
  for (let i = 0; i < execArgv.length; i++) {
    const m = /^--env-file(-if-exists)?(?:=(.*))?$/.exec(execArgv[i]);
    if (!m) continue;
    const name = m[2] ?? execArgv[++i];
    if (name) files.push({ name, optional: m[1] !== undefined });
  }
  return files;
}

/**
 * DATABASE_URL as an env file's text sets it, read with Node's own parser
 * (util.parseEnv: quotes, `export`, comments, the last line wins), or
 * undefined when the file does not set it.
 *
 * @param {string} text
 * @returns {string | undefined}
 */
export function envFileDatabaseUrl(text) {
  if (typeof util.parseEnv === "function") return util.parseEnv(text).DATABASE_URL;
  // Node before 20.12 has no parseEnv: the plain KEY=value lines this
  // project's env files use.
  /** @type {string | undefined} */
  let value;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.*)$/.exec(line);
    if (m) value = m[1].trim().replace(/^(['"`])(.*)\1$/, "$2");
  }
  return value;
}

/**
 * "project ref …abcd, port 6543": the last four characters of the Supabase
 * project reference (the part of the user name after its dot) and the port.
 * Never the URL, the host, the rest of the user name or the password.
 *
 * @param {string | undefined} url
 * @returns {string}
 */
export function databaseIdentity(url) {
  if (!url) return "DATABASE_URL is not set";
  // A password with an unencoded '/', '?' or '#' ends the authority early:
  // `user:12345/rest@host` parses as host `user`, port 12345, so the port
  // would show the password's leading digits. An '@' after the end of the
  // authority is that misparse; such a URL is not shown at all.
  const rest = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const end = rest.search(/[/?#]/);
  if (end !== -1 && rest.slice(end).includes("@")) return "DATABASE_URL is not a valid URL (not shown)";
  /** @type {URL} */
  let u;
  try {
    u = new URL(url);
  } catch {
    return "DATABASE_URL is not a valid URL (not shown)";
  }
  /** @type {string} */
  let user;
  try {
    user = decodeURIComponent(u.username);
  } catch {
    user = u.username;
  }
  const ref = (user.split(".")[1] ?? "").slice(-4);
  return `project ref ${ref ? `…${ref}` : "(none)"}, port ${u.port || "5432"}`;
}

/**
 * A production run: an env file whose name says prod (.env.prod.local), an
 * npm script whose name ends in :prod, or the script itself saying so (its
 * own --target=prod, say).
 *
 * @param {{ envFiles: readonly string[], lifecycleEvent?: string, explicit?: boolean }} run
 * @returns {boolean}
 */
export function isProductionRun({ envFiles, lifecycleEvent, explicit }) {
  if (explicit) return true;
  if (lifecycleEvent && /:prod$/.test(lifecycleEvent)) return true;
  return envFiles.some((name) => /prod/i.test(path.basename(name)));
}

/**
 * @typedef {{ name: string, url?: string, unreadable?: boolean }} EnvFileReading
 *   One env file the script was started with: the DATABASE_URL it sets
 *   (undefined when it sets none), or unreadable.
 * @typedef {{ ok: true, line: string } | { ok: false, message: string }} TargetDecision
 */

/**
 * The decision, before any connection: the identity line to print, or why a
 * production run is refused. Neither ever holds a URL or a password.
 *
 * @param {{ url: string | undefined, files: readonly EnvFileReading[], production: boolean }} input
 *   url: DATABASE_URL as this process sees it (the shell's when it set one).
 * @returns {TargetDecision}
 */
export function targetDecision({ url, files, production }) {
  const identity = `database: ${databaseIdentity(url)}`;
  if (files.length === 0) return { ok: true, line: url ? `${identity} (DATABASE_URL from the environment; no env file named)` : `${identity} (no env file named)` };

  const named = files.map((f) => f.name).join(", ");
  const unreadable = files.filter((f) => f.unreadable).map((f) => f.name);
  if (unreadable.length > 0) {
    if (production) return { ok: false, message: `Refusing to run: ${unreadable.join(", ")} could not be read, so which database DATABASE_URL names is not known. Nothing was run.` };
    return { ok: true, line: `${identity} (${unreadable.join(", ")} could not be read)` };
  }

  // Node applies the files in order, a later one overriding an earlier one.
  /** @type {string | undefined} */
  let fromFile;
  /** @type {string} */
  let source = named;
  for (const f of files) {
    if (f.url !== undefined) {
      fromFile = f.url;
      source = f.name;
    }
  }

  if (fromFile === undefined) {
    if (production) {
      return {
        ok: false,
        message: url
          ? `Refusing to run: ${named} sets no DATABASE_URL, so the one in this shell (${databaseIdentity(url)}) would be used. Nothing was run.`
          : `Refusing to run: ${named} sets no DATABASE_URL. Nothing was run.`,
      };
    }
    return { ok: true, line: url ? `${identity} (DATABASE_URL from the shell: ${named} sets none)` : `${identity} (${named} sets none)` };
  }
  if (url === fromFile) return { ok: true, line: `${identity} (DATABASE_URL from ${source})` };

  // The shell's value won (Node never overrides a variable already set).
  if (production) {
    return {
      ok: false,
      message: [
        `Refusing to run: DATABASE_URL in this shell (${databaseIdentity(url)}) is not the one in ${source} (${databaseIdentity(fromFile)}), and the shell's would be used. Nothing was run.`,
        "Remove it from the shell first (PowerShell: Remove-Item Env:DATABASE_URL; Git Bash: unset DATABASE_URL), then run again.",
      ].join("\n"),
    };
  }
  return { ok: true, line: `${identity} (DATABASE_URL from the shell, not ${source})` };
}

/**
 * Reads each env file named for this process. A missing optional file is left
 * out (Node skipped it too); a file that cannot be read is marked so.
 *
 * @param {{ name: string, optional: boolean }[]} files
 * @returns {EnvFileReading[]}
 */
function readEnvFiles(files) {
  /** @type {EnvFileReading[]} */
  const readings = [];
  for (const f of files) {
    let text;
    try {
      text = fs.readFileSync(path.resolve(f.name), "utf8");
    } catch (e) {
      if (f.optional && /** @type {{ code?: string }} */ (e)?.code === "ENOENT") continue;
      readings.push({ name: f.name, unreadable: true });
      continue;
    }
    readings.push({ name: f.name, url: envFileDatabaseUrl(text) });
  }
  return readings;
}

/**
 * Call before the first connection. Prints which database this run acts on
 * and returns; a refused production run prints why and exits with `exitCode`
 * (2 unless the script says otherwise), having connected to nothing.
 *
 * @param {{ production?: boolean, exitCode?: number }} [options]
 *   production: the script's own word that this is a production run.
 * @returns {void}
 */
export function checkDatabaseTarget(options = {}) {
  const named = envFilesOf(process.execArgv);
  const files = readEnvFiles(named);
  const production = isProductionRun({
    envFiles: named.map((f) => f.name),
    lifecycleEvent: process.env.npm_lifecycle_event,
    explicit: options.production,
  });
  const decision = targetDecision({ url: process.env.DATABASE_URL, files, production });
  if (!decision.ok) {
    console.error(decision.message);
    process.exit(options.exitCode ?? 2);
  }
  console.log(decision.line);
}
