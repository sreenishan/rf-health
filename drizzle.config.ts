import type { Config } from "drizzle-kit";

/**
 * Postgres (Supabase). The URL comes from the environment only: `.env.local`
 * locally, never committed. `npm run db:generate` writes SQL migrations to
 * ./drizzle; `npm run db:migrate` applies them.
 */
export default {
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
} satisfies Config;
