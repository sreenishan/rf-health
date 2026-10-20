/**
 * Owner-run, read-only check (P0-9, HMIS-018): how many logins still sign in
 * with a given password, typically the old demo password every seeded login
 * once shared. Run it against production after rotating the passwords; the
 * expected answer is 0.
 *
 *   npm run db:check-passwords          the dev database (.env.local)
 *   npm run db:check-passwords:prod     PRODUCTION (.env.prod.local)
 *
 * The password to test is given in HMS_CHECK_PASSWORD, or typed at a hidden
 * prompt, which is offered only at a terminal: where input is not a terminal
 * (Git Bash's mintty, a CI job, input redirected or closed) it refuses rather
 * than risk showing what is typed, and points to HMS_CHECK_PASSWORD. The
 * password is never printed or stored. The check reads usernames and password
 * hashes in a READ ONLY transaction, compares in memory, and prints how many
 * logins were checked, how many match, and each matching login's username,
 * role and status. It never prints a hash.
 *
 * It prints which database it reads first (project reference and port only),
 * and the :prod run refuses when a DATABASE_URL in the shell would win over
 * .env.prod.local (./database-target.mjs).
 *
 * Exit codes, so it can gate a deployment (./check-passwords-rules.ts):
 *   0  checked, and no login matches; only together with the printed line
 *      "Logins that still sign in with this password: 0."
 *   1  checked, and at least one login matches (each is listed)
 *   2  no password given (none typed, the input closed, or no terminal to ask
 *      at): nothing checked
 *   3  the connection or the query failed: nothing checked
 *   4  the check could not start (its modules would not load, DATABASE_URL is
 *      not set, or a shell DATABASE_URL would win on :prod): nothing checked
 */
import { checkDatabaseTarget } from "./database-target.mjs";
import { CHECK_EXIT, askHidden, checkReport, givenPassword, passwordSource, type MatchedLogin } from "./check-passwords-rules";

/** Stop with this message and code. */
function stop(code: number, message: string): never {
  console.log(message);
  process.exit(code);
}

/**
 * The database modules, loaded here rather than imported at the top, so a
 * failure to load them (for example, run without --conditions=react-server)
 * is a setup failure (4), never read as "a login matches" (1).
 */
async function loadModules() {
  const [{ asc, sql }, { db, appUser }, { failureMessage }, { verifyPassword }] = await Promise.all([
    import("drizzle-orm"),
    import("@/lib/db"),
    import("@/lib/db/errors"),
    import("@/lib/passwords"),
  ]);
  return { asc, sql, db, appUser, failureMessage, verifyPassword };
}

async function main() {
  // Which database, before the password is asked for; a shell DATABASE_URL that would
  // win over .env.prod.local is refused (nothing checked).
  checkDatabaseTarget({ exitCode: CHECK_EXIT.setupFailed });
  if (!process.env.DATABASE_URL) stop(CHECK_EXIT.setupFailed, "DATABASE_URL is not set. Nothing checked.");

  const m = await loadModules().catch((e: unknown) => {
    const why = (e instanceof Error ? e.message : String(e)).trim().replace(/\.?$/, ".");
    return stop(CHECK_EXIT.setupFailed, `The check could not start: ${why} Nothing checked.`);
  });

  const source = passwordSource(process.env.HMS_CHECK_PASSWORD, !!process.stdin.isTTY);
  if (source.kind === "refused") stop(source.exit, source.message);
  const given = givenPassword(source.kind === "environment" ? source.password : await askHidden("Password to look for (not shown): "));
  if (!given.check) stop(given.exit, given.message);

  const logins = await m.db
    .transaction(async (tx) => {
      await tx.execute(m.sql`set transaction read only`);
      return await tx
        .select({ username: m.appUser.username, role: m.appUser.role, active: m.appUser.active, hash: m.appUser.passwordHash })
        .from(m.appUser)
        .orderBy(m.asc(m.appUser.id));
    })
    .catch((e: unknown) => {
      console.error(m.failureMessage(e));
      return process.exit(CHECK_EXIT.queryFailed);
    });

  const matches: MatchedLogin[] = [];
  let withPassword = 0;
  for (const l of logins) {
    if (!l.hash) continue;
    withPassword += 1;
    if (await m.verifyPassword(given.password, l.hash)) matches.push({ username: l.username ?? "(no username)", role: l.role, active: l.active });
  }

  const report = checkReport(logins.length, withPassword, matches);
  for (const line of report.lines) console.log(line);
  process.exit(report.exit);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(CHECK_EXIT.queryFailed);
});
