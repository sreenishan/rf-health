import { inspect } from "node:util";
import { expect, test } from "@playwright/test";
import { DrizzleQueryError, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { withholdQueryParams } from "../src/lib/db/redact";
import { failureMessage, isDeadlock } from "../src/lib/db/errors";

/**
 * A failed query must never put its bound values (a session id, a password
 * hash, a patient's details) in the server log. Drizzle 0.44+ writes them into
 * DrizzleQueryError's message, stack and params; src/lib/db/redact.ts withholds
 * them. Pure: a stand-in pg client that refuses every query, no database.
 */

const SECRET = "sess-7f3a9c-not-for-logs";

async function failedQuery(pgError: Error & { code?: string }): Promise<DrizzleQueryError> {
  withholdQueryParams();
  const client = {
    query: async () => {
      throw pgError;
    },
  };
  const db = drizzle(client as never);
  const err = await db.execute(sql`select user_id from session where id = ${SECRET} and expires_at > now()`).then(
    () => null,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(DrizzleQueryError);
  return err as DrizzleQueryError;
}

test("a failed query keeps the statement and the Postgres error, never a bound value", async () => {
  const err = await failedQuery(Object.assign(new Error("connection terminated unexpectedly"), { code: "57P01" }));

  // Message, stack and the logged object (what console.error prints) are all free of the value.
  for (const text of [err.message, String(err.stack), inspect(err, { depth: 5 })]) {
    expect(text).not.toContain(SECRET);
  }
  expect(err.params).toEqual([]);
  // What a log reader needs is still there: the statement with placeholders, and the reason.
  expect(err.message).toContain("select user_id from session where id = $1");
  expect(err.message).toContain("params: 1 withheld");
  expect(String(err.stack)).toMatch(/\n {4}at /);
  expect(failureMessage(err)).toBe("connection terminated unexpectedly");
});

test("the Postgres error stays reachable, so deadlock and duplicate handling still work", async () => {
  const deadlock = await failedQuery(Object.assign(new Error("deadlock detected"), { code: "40P01" }));
  expect(isDeadlock(deadlock)).toBe(true);

  const duplicate = await failedQuery(Object.assign(new Error("duplicate key value"), { code: "23505" }));
  expect((duplicate.cause as { code?: string }).code).toBe("23505");
});

test("installing twice wraps once", async () => {
  withholdQueryParams();
  withholdQueryParams();
  const err = await failedQuery(new Error("boom"));
  expect(err.message.match(/withheld/g)).toHaveLength(1);
});
