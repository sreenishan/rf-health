/**
 * Database commands against the database in DATABASE_URL (.env.local).
 *
 *   npm run db:migrate   apply version-controlled migrations in ./drizzle
 *   npm run db:seed      load the demo data, ONLY into an empty database
 *
 * The seed never wipes: if the database already has data it stops. Resetting
 * a populated demo is done from the app (Administrator, Reset Demo).
 */
import path from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { runSeed } from "@/lib/seed";

async function main() {
  const command = process.argv[2];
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
    }
  } else {
    console.log("Usage: db migrate | db seed");
    process.exitCode = 1;
  }
  process.exit();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
