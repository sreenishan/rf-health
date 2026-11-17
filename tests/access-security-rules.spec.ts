import { expect, test } from "@playwright/test";
import { NAV_BY_ROLE, canAccess, type Role } from "../src/lib/access";
import { canAct } from "../src/lib/action-roles";
import { MAX_ROW_ID, parseId } from "../src/lib/ids";
import {
  REFUSAL_REPEAT_MS,
  SECURITY_ACTIONS,
  actionsIn,
  accessRefusedEvent,
  loginSaveEvents,
  refusedPath,
  type LoginFields,
} from "../src/lib/security-events";
import { FAILURE_WINDOW_MS, MAX_FAILURES, isLocked, throttleKey, whenCountingFails, windowStart } from "../src/lib/sign-in-lock";
import { recordRefusalOnce, type RefusalRecord } from "../src/lib/security-record";
import * as schema from "../src/lib/db/schema";
import { DrizzleQueryError, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";

/**
 * W3 security and access rules, as pure functions (no page, no server, no
 * database):
 *
 * - GAP-210: a screen that only runs one action opens for exactly the roles
 *   that action accepts, so canAccess (and the menus built from it) agrees with
 *   the page's own canAct check and the action's authorize().
 * - GAP-154: route ids are parsed with a range check: nothing outside 1 to
 *   2,147,483,647 (the integer id columns) reaches the database.
 * - GAP-090: what a refused screen or action records, and the one-a-minute
 *   repeat rule. F2: recording a refusal only TRIES its advisory lock
 *   (pg_try_advisory_xact_lock) and returns at once when another request holds
 *   it; the blocking form is never sent, so no request waits on another's
 *   logging (recordRefusalOnce, against a stand-in client).
 * - GAP-091: the sign-in lock's threshold and window are unchanged, and a
 *   password the administrator sets says when it cleared a lock. An attempt
 *   that cannot be counted is refused unchecked, except where the lock's
 *   table does not exist yet.
 */

const ROLES: Role[] = ["front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "admin"];
const roleLabel = (r: string) =>
  ({ front_desk: "Front Desk", doctor: "Doctor", nurse: "Nurse", pharmacy: "Pharmacy", admin: "Administrator" })[r] ?? r;

test("GAP-210: Plan Surgery and Add Event open for exactly the roles their action accepts", () => {
  for (const role of ROLES) {
    expect(canAccess(role, "/surgeries/new"), `${role} /surgeries/new`).toBe(canAct(role, "planSurgery"));
    // Appointments became the Calendar (hospital feedback step 2, owner 17 Nov 2026): Add Event is the action screen.
    expect(canAccess(role, "/calendar/new"), `${role} /calendar/new`).toBe(canAct(role, "createCalendarEvent"));
  }
  // The roles the verification found refused by the page after canAccess let them in.
  expect(canAccess("front_desk", "/surgeries/new")).toBe(false);
  expect(canAccess("nurse", "/surgeries/new")).toBe(false);
  // The front desk reads the calendars and adds nothing to them.
  expect(canAccess("front_desk", "/calendar/new")).toBe(false);
  // Who works there still opens it, and the lists around them are unchanged.
  expect(canAccess("doctor", "/surgeries/new")).toBe(true);
  expect(canAccess("doctor", "/calendar/new")).toBe(true);
  expect(canAccess("admin", "/calendar/new")).toBe(true);
  // D-09: planning surgery is clinical, refused to the administrator, so its screen is too.
  expect(canAccess("admin", "/surgeries/new")).toBe(false);
  for (const role of ["front_desk", "nurse", "doctor"]) expect(canAccess(role, "/surgeries"), role).toBe(true);
  for (const role of ["front_desk", "doctor", "admin"]) expect(canAccess(role, "/calendar"), role).toBe(true);
  for (const role of ["nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd"] as const) {
    expect(canAccess(role, "/calendar"), role).toBe(false);
  }
  expect(canAccess("front_desk", "/calendar/12")).toBe(true);
  expect(canAccess("doctor", "/calendar/12")).toBe(true);
  // The Appointments screens are retired: no role but the administrator (who opens every address) reaches them.
  for (const role of ["front_desk", "doctor"]) expect(canAccess(role, "/appointments"), role).toBe(false);
  expect(canAccess("nurse", "/surgeries/3")).toBe(true);
  // No menu offers a screen its role may not open.
  for (const role of ROLES) for (const item of NAV_BY_ROLE[role]) expect(canAccess(role, item.href), `${role} ${item.href}`).toBe(true);
});

test("GAP-154: an id is a whole number within the integer id range, or nothing", () => {
  expect(MAX_ROW_ID).toBe(2_147_483_647);
  expect(parseId("1")).toBe(1);
  expect(parseId("48")).toBe(48);
  expect(parseId("007")).toBe(7);
  expect(parseId(" 12 ")).toBe(12);
  expect(parseId(25)).toBe(25);
  expect(parseId("2147483647")).toBe(2_147_483_647);
  for (const bad of ["2147483648", "99999999999", "0", "-1", "+5", "1.5", "1e3", "0x10", "abc", "", "12abc", "9".repeat(40)]) {
    expect(parseId(bad), JSON.stringify(bad)).toBeNull();
  }
  expect(parseId(undefined)).toBeNull();
  expect(parseId(null)).toBeNull();
  expect(parseId(1.5)).toBeNull();
  expect(parseId(2 ** 31)).toBeNull();
});

test("GAP-090: a refused screen names the login, its role and the address; nothing else", () => {
  const e = accessRefusedEvent({ name: "Mary Thomas", role: "nurse" }, { kind: "page", path: "/billing/22" }, roleLabel);
  expect(e.action).toBe("access.page_refused");
  expect(e.entity).toBe("/billing/22");
  expect(e.summary).toBe("Mary Thomas (Nurse) was refused the screen /billing/22: it is not one of the Nurse role's screens");
  expect(e.changes).toEqual([
    { field: "Screen", from: null, to: "/billing/22" },
    { field: "Role", from: null, to: "Nurse" },
  ]);
  // A long or odd address is kept printable and short.
  const long = `/x/${"a".repeat(400)}`;
  expect(refusedPath(long)?.length).toBe(201);
  expect(refusedPath("/a\u0000b\nc")).toBe("/abc");
  expect(refusedPath("   ")).toBeNull();
  expect(accessRefusedEvent({ name: "M", role: "nurse" }, { kind: "page", path: null }, roleLabel).entity).toBe("(no address)");
});

test("GAP-090: a refused action is named when the request names it, else by its id or the address it was sent to", () => {
  const named = accessRefusedEvent(
    { name: "Sujatha Kumari", role: "front_desk" },
    { kind: "action", action: "planSurgery", actionId: "40c38a8e", path: "/surgeries/new", allowedRoles: ["doctor"] },
    roleLabel
  );
  expect(named.action).toBe("access.action_refused");
  expect(named.entity).toBe("planSurgery");
  expect(named.summary).toBe("Sujatha Kumari (Front Desk) was refused the action planSurgery, sent from /surgeries/new: it is for Doctor");
  expect(named.changes).toContainEqual({ field: "Allowed roles", from: null, to: "Doctor" });

  const byId = accessRefusedEvent(
    { name: "Mary Thomas", role: "nurse" },
    { kind: "action", action: null, actionId: "40c38a8eff", path: "/masters/security", allowedRoles: ["admin"] },
    roleLabel
  );
  expect(byId.entity).toBe("#40c38a8eff");
  expect(byId.summary).toMatch(/refused an action, sent from \/masters\/security \(id 40c38a8eff\): it is for Administrator$/);

  const unknown = accessRefusedEvent(
    { name: "Mary Thomas", role: "nurse" },
    { kind: "action", action: null, actionId: null, path: "/masters/security", allowedRoles: ["admin"] },
    roleLabel
  );
  expect(unknown.entity).toBe("(not identified) /masters/security");
  expect(unknown.summary).toMatch(/not identified: the form was sent without its script/);

  // Whatever a client puts in the headers, only an identifier is kept as a name or an id.
  const forged = accessRefusedEvent(
    { name: "Mary Thomas", role: "nurse" },
    { kind: "action", action: "<script>", actionId: "../../etc", path: "/x", allowedRoles: ["admin"] },
    roleLabel
  );
  expect(forged.entity).toBe("(not identified) /x");
});

test("GAP-090: refusals are recorded once a minute per login and target, under their own Audit Log filter", () => {
  expect(REFUSAL_REPEAT_MS).toBe(60_000);
  expect(actionsIn("access_refused").sort()).toEqual(["access.action_refused", "access.page_refused"]);
  expect(SECURITY_ACTIONS["user.sign_in_lock_cleared"].category).toBe("users");
  expect(SECURITY_ACTIONS["password.change_refused"].category).toBe("passwords");
});

/* ── F2: recording a refusal tries its lock and never waits for it ───────── */

type SentQuery = { text: string; params: unknown[] };

/**
 * A stand-in pg client for recordRefusalOnce, answering as Postgres would.
 * `held`: another request holds this refusal's advisory lock, so the TRIED
 * lock answers false at once, and the BLOCKING form (pg_advisory_xact_lock)
 * never answers: it would wait for that request. `recent`: rows the repeat
 * check finds. `lockFails`: the lock statement itself fails.
 */
function refusalClient(o: { held: boolean; recent?: number; lockFails?: Error }) {
  const sent: SentQuery[] = [];
  const client = {
    query: (q: string | { text: string }, params?: unknown[]) => {
      const text = typeof q === "string" ? q : q.text;
      sent.push({ text, params: params ?? [] });
      if (/pg_try_advisory_xact_lock\(/.test(text)) {
        return o.lockFails ? Promise.reject(o.lockFails) : Promise.resolve({ rows: [{ locked: !o.held }], rowCount: 1 });
      }
      if (/pg_advisory_xact_lock\(/.test(text)) return o.held ? new Promise(() => {}) : Promise.resolve({ rows: [{}], rowCount: 1 });
      if (/^select .* from "security_event"/i.test(text)) {
        return Promise.resolve({ rows: Array.from({ length: o.recent ?? 0 }, (_, i) => [i + 1]), rowCount: o.recent ?? 0 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
  };
  // The app's schema, as the real database has it.
  return { db: drizzle(client as never, { schema }), sent };
}

/** Each statement sent, as the step it is. */
const steps = (sent: SentQuery[]) =>
  sent.map(({ text }) =>
    /^begin/i.test(text) ? "begin"
    : /^commit/i.test(text) ? "commit"
    : /^rollback/i.test(text) ? "rollback"
    : /pg_try_advisory_xact_lock\(/.test(text) ? "try-lock"
    : /pg_advisory_xact_lock\(/.test(text) ? "wait-lock"
    : /^select/i.test(text) ? "select"
    : /^insert/i.test(text) ? "insert"
    : text
  );

/** The promise's value, or "still waiting" if it has not settled within `ms`. */
async function settled<T>(p: Promise<T>, ms = 2_000): Promise<T | "still waiting"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting = new Promise<"still waiting">((resolve) => (timer = setTimeout(() => resolve("still waiting"), ms)));
  try {
    return await Promise.race([p, waiting]);
  } finally {
    clearTimeout(timer);
  }
}

const REFUSAL: RefusalRecord = {
  actorId: 7,
  action: "access.page_refused",
  entity: "/billing/1",
  summary: "Sujatha (Nurse) was refused the screen /billing/1",
  changes: [],
  source: { ip: null, userAgent: null },
};
const REFUSED_AT = new Date("2026-10-19T10:00:00Z");
const TRY_LOCK = "select pg_try_advisory_xact_lock(hashtext('access_refused'), hashtext($1)) as locked";

test("F2: a refusal being recorded by another request: the lock is only tried, and it returns at once without a read or a write", async () => {
  const { db, sent } = refusalClient({ held: true });
  // With a blocking lock (pg_advisory_xact_lock, which F2 replaced on the hardening branch before PR #14 merged) this never settles: it waits for the holder.
  expect(await settled(recordRefusalOnce(db, REFUSAL, REFUSED_AT)), "it waited for the other request's lock").toBe("being-recorded");
  expect(steps(sent)).toEqual(["begin", "try-lock", "commit"]);
  expect(sent[1].text).toBe(TRY_LOCK);
  expect(sent[1].params).toEqual(["7|access.page_refused|/billing/1"]);
  expect(sent.filter((q) => /pg_advisory_xact_lock\(/.test(q.text)), "the blocking lock is never sent").toEqual([]);
});

test("F2: with the lock, a refusal already recorded this minute is not written again", async () => {
  const { db, sent } = refusalClient({ held: false, recent: 1 });
  expect(await settled(recordRefusalOnce(db, REFUSAL, REFUSED_AT))).toBe("already-recorded");
  expect(steps(sent)).toEqual(["begin", "try-lock", "select", "commit"]);
  // The repeat check: this action, since one minute before, by this login, on this target.
  expect(sent[2].params).toEqual(["access.page_refused", "2026-10-19T09:59:00.000Z", 7, "/billing/1", 1]);
});

test("F2: with the lock and nothing recorded this minute, exactly one event is inserted", async () => {
  const { db, sent } = refusalClient({ held: false, recent: 0 });
  expect(await settled(recordRefusalOnce(db, REFUSAL, REFUSED_AT))).toBe("recorded");
  expect(steps(sent)).toEqual(["begin", "try-lock", "select", "insert", "commit"]);
  expect(sent[1].text).toBe(TRY_LOCK);
  expect(sent[3].text).toMatch(/^insert into "security_event"/);
  expect(sent[3].params).toEqual(expect.arrayContaining(["access.page_refused", 7, "/billing/1", REFUSAL.summary]));
});

test("F2: a lock statement that fails rolls the transaction back and rejects (the caller treats recording as best effort)", async () => {
  const cancelled = Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
  const { db, sent } = refusalClient({ held: false, lockFails: cancelled });
  const outcome = await settled(recordRefusalOnce(db, REFUSAL, REFUSED_AT).then(() => "resolved", () => "rejected"));
  expect(outcome).toBe("rejected");
  expect(steps(sent)).toEqual(["begin", "try-lock", "rollback"]);
});

test("GAP-091: the lock's threshold and window are unchanged; My Account counts under the username", () => {
  expect(MAX_FAILURES).toBe(5);
  expect(FAILURE_WINDOW_MS).toBe(15 * 60 * 1000);
  expect(isLocked(4)).toBe(false);
  expect(isLocked(5)).toBe(true);
  const now = new Date("2026-10-17T10:00:00Z");
  expect(windowStart(now).toISOString()).toBe("2026-10-17T09:45:00.000Z");
  expect(throttleKey({ id: 7, username: "Sujatha" })).toBe("sujatha");
  expect(throttleKey({ id: 7, username: null })).toBe("#7");
});

test("GAP-091: a password the administrator sets says when it cleared a sign-in lock", () => {
  const login: LoginFields = { name: "Farhan Qureshi", username: "farhan", role: "lab", active: true, consultant: null };
  const opts = { passwordSet: true, ownAccount: false, roleLabel };
  const [reset] = loginSaveEvents(login, login, { ...opts, signInLockCleared: true });
  expect(reset.action).toBe("user.password_reset");
  expect(reset.changes).toContainEqual({ field: "Sign-in lock", from: "Locked (too many unsuccessful sign-ins)", to: "Cleared by the new password" });
  const [plain] = loginSaveEvents(login, login, opts);
  expect(plain.changes.some((c) => c.field === "Sign-in lock")).toBe(false);
  // No password set, nothing cleared, whatever the flag says.
  expect(loginSaveEvents(login, login, { ...opts, passwordSet: false, signInLockCleared: true })).toEqual([]);
  const [created] = loginSaveEvents(null, login, { ...opts, signInLockCleared: true });
  expect(created.changes).toContainEqual({ field: "Sign-in lock", from: "Locked (too many unsuccessful sign-ins)", to: "Cleared by the new password" });
});

/** The error Drizzle throws when Postgres (or the connection) refuses a query, as the throttle sees it. */
async function refusedQuery(pgError: Error & { code?: string }): Promise<unknown> {
  const client = {
    query: async () => {
      throw pgError;
    },
  };
  const db = drizzle(client as never);
  return db.execute(sql`select count(*)::int from sign_in_failure where username = ${"sujatha"}`).then(
    () => null,
    (e: unknown) => e
  );
}

test("GAP-091: an attempt that cannot be counted is refused unchecked; only a missing lock table lets it through", async () => {
  const pgError = (message: string, code?: string) => Object.assign(new Error(message), code ? { code } : {});
  // The table is not there yet (a deployment ahead of its migration): fail open.
  const missing = await refusedQuery(pgError('relation "sign_in_failure" does not exist', "42P01"));
  expect(missing).toBeInstanceOf(DrizzleQueryError);
  expect(whenCountingFails(missing)).toBe("allowed");
  expect(whenCountingFails(pgError('relation "sign_in_failure" does not exist', "42P01"))).toBe("allowed");
  // Anything else fails closed: the database refusing, a dropped connection, a
  // timeout, a lock it could not take, an error with no code at all.
  for (const [message, code] of [
    ["terminating connection due to administrator command", "57P01"],
    ["connection failure", "08006"],
    ["canceling statement due to statement timeout", "57014"],
    ["sorry, too many clients already", "53300"],
    ["permission denied for table sign_in_failure", "42501"],
    ["could not serialize access due to concurrent update", "40001"],
    ["Connection terminated unexpectedly", undefined],
  ] as const) {
    expect(whenCountingFails(await refusedQuery(pgError(message, code))), `${code ?? "no code"}: ${message}`).toBe("unavailable");
    expect(whenCountingFails(pgError(message, code)), `${code ?? "no code"}, unwrapped`).toBe("unavailable");
  }
  expect(whenCountingFails(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" }))).toBe("unavailable");
  expect(whenCountingFails(new TypeError("Cannot read properties of undefined"))).toBe("unavailable");
  expect(whenCountingFails(undefined)).toBe("unavailable");
  expect(whenCountingFails(null)).toBe("unavailable");
});
