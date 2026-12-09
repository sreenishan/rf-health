import "server-only";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { withholdQueryParams } from "./redact";

/**
 * Supabase Postgres through the transaction pooler (port 6543). `DATABASE_URL`
 * lives only in server environment variables (`.env.local` locally, Vercel's
 * encrypted settings in production) and is never sent to the browser.
 *
 * The `pg` driver runs one query at a time per connection. postgres.js
 * pipelines several, which stalled requests on Supabase's pooler, and session
 * mode ran out of connections on Vercel.
 */
function open() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. See README, 'Database'.");
  withholdQueryParams();
  const pool = new Pool({
    connectionString: url,
    max: process.env.VERCEL ? 5 : 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
    ssl: tls(),
  });
  return drizzle(pool, { schema });
}

/**
 * Always encrypted. Supabase signs its certificates with its own CA, which is
 * not in Node's store, so the certificate is only *verified* when that CA is
 * supplied as DATABASE_CA_CERT (the PEM text from Supabase: Database settings,
 * SSL Configuration, Download certificate; "\n" escapes are accepted for env
 * UIs that keep values on one line). Verified, nothing between the server and
 * Supabase can pose as the database. Without it: encrypted, unverified, as before.
 */
function tls() {
  const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n").trim();
  return ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false };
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

export * from "./nmc-schema";
export * from "./dietary-schema";
