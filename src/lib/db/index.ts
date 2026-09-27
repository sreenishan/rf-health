import "server-only";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";

/**
 * Supabase Postgres. `DATABASE_URL` is the Supabase transaction-pooler
 * connection string; it lives only in server environment variables
 * (`.env.local` locally, Vercel's encrypted settings in production) and is
 * never sent to the browser. Prepared statements are off because the
 * transaction pooler does not support them.
 */
function open() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. See README, 'Database'.");
  const client = postgres(url, { prepare: false, max: 5, idle_timeout: 20, connect_timeout: 15 });
  return drizzle(client, { schema });
}

/** The first row of a query result, or undefined: `await q.then(first)`. */
export const first = <T>(rows: T[]): T | undefined => rows[0];

/** The row an INSERT ... RETURNING produced. An insert that succeeded always returns one. */
export const one = <T>(rows: T[]): T => {
  if (rows.length === 0) throw new Error("Expected a returned row");
  return rows[0];
};

/**
 * Opened on first use, not at import: `next build` imports every page, and a
 * build machine has no reason to hold the database URL.
 */
const g = globalThis as unknown as { __hmsDb?: ReturnType<typeof open> };
export const db = new Proxy({} as ReturnType<typeof open>, {
  get(_target, prop) {
    g.__hmsDb ??= open();
    const value = Reflect.get(g.__hmsDb, prop);
    return typeof value === "function" ? value.bind(g.__hmsDb) : value;
  },
});

export type Db = typeof db;
export { schema };
export * from "./schema";
