/**
 * Owner-run, read-only check (P0-9, HMIS-018): how many logins still sign in
 * with a given password, typically the old demo password every seeded login
 * once shared. Run it against production after rotating the passwords; the
 * expected answer is 0.
 *
 *   npm run db:check-passwords          the dev database (.env.local)
 *   npm run db:check-passwords:prod     PRODUCTION (.env.prod.local)
 *
 * The password to test is typed at the prompt (not shown), or given in
 * HMS_CHECK_PASSWORD. It is never printed or stored. The check reads usernames
 * and password hashes in a READ ONLY transaction, compares in memory, and
 * prints how many logins were checked, how many match, and each matching
 * login's username, role and status. It never prints a hash. Exit code 1 when
 * any login matches, so it can gate a deployment.
 *
 * It prints which database it reads first (project reference and port only),
 * and the :prod run refuses when a DATABASE_URL in the shell would win over
 * .env.prod.local (./database-target.mjs).
 */
import readline from "node:readline";
import { asc, sql } from "drizzle-orm";
import { db, appUser } from "@/lib/db";
import { failureMessage } from "@/lib/db/errors";
import { verifyPassword } from "@/lib/passwords";
import { checkDatabaseTarget } from "./database-target.mjs";

/** Ask for the password without echoing it (a pipe is read as is). */
function askHidden(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  const out = rl as unknown as { _writeToOutput?: (s: string) => void };
  let muted = false;
  const write = out._writeToOutput?.bind(rl);
  if (write) out._writeToOutput = (s: string) => (muted ? undefined : write(s));
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

async function main() {
  // Which database, before the password is asked for; refused (nothing checked) when a
  // shell DATABASE_URL would win over .env.prod.local.
  checkDatabaseTarget();
  const candidate = process.env.HMS_CHECK_PASSWORD || (await askHidden("Password to look for (not shown): "));
  if (!candidate) {
    console.log("No password given. Nothing checked.");
    process.exit(2);
  }

  const logins = await db.transaction(async (tx) => {
    await tx.execute(sql`set transaction read only`);
    return await tx
        .select({ username: appUser.username, role: appUser.role, active: appUser.active, hash: appUser.passwordHash })
        .from(appUser)
        .orderBy(asc(appUser.id));
  });

  const matches: { username: string; role: string; active: boolean }[] = [];
  let withPassword = 0;
  for (const l of logins) {
    if (!l.hash) continue;
    withPassword += 1;
    if (await verifyPassword(candidate, l.hash)) matches.push({ username: l.username ?? "(no username)", role: l.role, active: l.active });
  }

  console.log(`Logins: ${logins.length} (${withPassword} with a password, ${logins.length - withPassword} without).`);
  console.log(`Logins that still sign in with this password: ${matches.length}.`);
  for (const m of matches) console.log(`  ${m.username}  ${m.role}  ${m.active ? "active" : "disabled"}`);
  if (matches.length > 0) {
    console.log("Set a new password for each in Masters, Users & Roles (the user must then change it at the next sign-in).");
  }
  process.exit(matches.length > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(failureMessage(e));
  process.exit(3);
});
