import { DrizzleQueryError } from "drizzle-orm";
import { PgPreparedQuery } from "drizzle-orm/pg-core";

/**
 * Since Drizzle 0.44 a failed query throws DrizzleQueryError, whose message,
 * stack and `params` carry every bound value: a session id, a password hash,
 * a patient's name and phone. An error nobody catches is written to the server
 * log (and Vercel keeps it). This copy keeps the statement (placeholders only)
 * and Postgres's own error as `cause`, which is all a log reader needs and all
 * isDeadlock and isUniqueViolation read, and withholds the values.
 */
export function withheldParams(e: DrizzleQueryError): DrizzleQueryError {
  const safe = new DrizzleQueryError(e.query, [], e.cause);
  safe.message = `Failed query: ${e.query}\nparams: ${e.params.length} withheld`;
  // The original stack's header repeats the message with the values: keep only its frames.
  const frames = (e.stack ?? "").split("\n").filter((line) => line.startsWith("    at "));
  safe.stack = [`${safe.name}: ${safe.message}`, ...frames].join("\n");
  return safe;
}

type QueryWithCache = (this: unknown, ...args: unknown[]) => Promise<unknown>;
let installed = false;

/**
 * Route every Postgres query's failure through withheldParams. Every query,
 * transaction and migration runs through PgPreparedQuery.queryWithCache, the
 * one place Drizzle builds the error. Refuses to start if that method is gone
 * (a Drizzle upgrade renamed it) rather than log values silently;
 * tests/db-errors.spec.ts checks the result.
 */
export function withholdQueryParams(): void {
  if (installed) return;
  const proto = PgPreparedQuery.prototype as unknown as { queryWithCache?: QueryWithCache };
  const original = proto.queryWithCache;
  if (typeof original !== "function") {
    throw new Error("Drizzle no longer has PgPreparedQuery.queryWithCache: update src/lib/db/redact.ts before running.");
  }
  proto.queryWithCache = async function (this: unknown, ...args: unknown[]) {
    try {
      return await original.apply(this, args);
    } catch (e) {
      throw e instanceof DrizzleQueryError ? withheldParams(e) : e;
    }
  };
  installed = true;
}
