/**
 * Database commands against the database in DATABASE_URL (.env.local).
 *
 *   npm run db:migrate   apply version-controlled migrations in ./drizzle
 *   npm run db:seed      load the demo data, ONLY into an empty database
 *
 * The seed never wipes: if the database already has data it stops. Resetting
 * a populated demo is done from the app (Administrator, Reset Demo, where
 * HMS_ALLOW_RESET=1 allows it). Seeded logins get the password in
 * HMS_SEED_PASSWORD (to be changed at first sign-in), or none when it is unset.
 *
 * Both print which database they act on first (project reference and port
 * only), and `db:migrate:prod` refuses to run when a DATABASE_URL in the shell
 * would win over .env.prod.local (./database-target.mjs).
 */
import path from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "@/lib/db";
import { failureMessage } from "@/lib/db/errors";
import * as s from "@/lib/db/schema";
import { runSeed } from "@/lib/seed";
import { checkDatabaseTarget } from "./database-target.mjs";

async function main() {
  const command = process.argv[2];
  if (command === "migrate" || command === "seed") checkDatabaseTarget();
  if (command === "migrate") {
    await migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    console.log("Migrations applied.");
  } else if (command === "seed") {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.hospitalProfile);
    if (n > 0) {
      console.log("The database already has data. Nothing seeded (use Reset Demo in the app to start over).");
    } else {
      const t = Date.now();
      await runSeed(db);
      console.log(`Demo data seeded in ${((Date.now() - t) / 1000).toFixed(1)} s.`);
      console.log(
        process.env.HMS_SEED_PASSWORD
          ? "Every seeded login has the password in HMS_SEED_PASSWORD and must change it at its first sign-in."
          : "The seeded logins have no password (HMS_SEED_PASSWORD was not set): sign in with demo mode, then set passwords in Masters, Users & Roles."
      );
    }
  } else {
    console.log("Usage: db migrate | db seed");
    process.exitCode = 1;
  }
  process.exit();
}

main().catch((e) => {
  console.error(failureMessage(e));
  process.exit(1);
});
