import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

/**
 * Locally the demo database is a file in the repo, which is the whole point —
 * the demo runs from a laptop with no network. On a serverless host the bundle
 * is read-only and /tmp is the only writable path, so the database is created
 * there on first request instead. HMS_DB_PATH overrides both.
 *
 * Note what that costs on serverless: /tmp belongs to one instance, so each
 * instance seeds its own copy and data written on one is invisible to another.
 * Fine for clicking around a preview, wrong for presenting to a client — for
 * that, run it locally.
 */
const DB_PATH =
  process.env.HMS_DB_PATH ??
  (process.env.VERCEL ? "/tmp/hms-demo.db" : path.join(process.cwd(), "data", "demo.db"));
const DB_DIR = path.dirname(DB_PATH);

function open() {
  fs.mkdirSync(DB_DIR, { recursive: true });
  const sqlite = new Database(DB_PATH);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  return drizzle(sqlite, { schema });
}

// Next dev recompiles modules per request; without this the process would leak
// a new SQLite handle on every hot reload.
const g = globalThis as unknown as { __hmsDb?: ReturnType<typeof open> };
export const db = g.__hmsDb ?? open();
if (process.env.NODE_ENV !== "production") g.__hmsDb = db;

export { schema };
export * from "./schema";
