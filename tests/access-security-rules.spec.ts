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
 *   repeat rule.
 * - GAP-091: the sign-in lock's threshold and window are unchanged, and a
 *   password the administrator sets says when it cleared a lock. An attempt
 *   that cannot be counted is refused unchecked, except where the lock's
 *   table does not exist yet.
 */

const ROLES: Role[] = ["front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "admin"];
const roleLabel = (r: string) =>
  ({ front_desk: "Front Desk", doctor: "Doctor", nurse: "Nurse", pharmacy: "Pharmacy", admin: "Administrator" })[r] ?? r;

test("GAP-210: Plan Surgery and Book Appointment open for exactly the roles their action accepts", () => {
  for (const role of ROLES) {
    expect(canAccess(role, "/surgeries/new"), `${role} /surgeries/new`).toBe(canAct(role, "planSurgery"));
    expect(canAccess(role, "/appointments/new"), `${role} /appointments/new`).toBe(canAct(role, "bookAppointment"));
  }
  // The roles the verification found refused by the page after canAccess let them in.
  expect(canAccess("front_desk", "/surgeries/new")).toBe(false);
  expect(canAccess("nurse", "/surgeries/new")).toBe(false);
  expect(canAccess("doctor", "/appointments/new")).toBe(false);
  // Who works there still opens it, and the lists around them are unchanged.
  expect(canAccess("doctor", "/surgeries/new")).toBe(true);
  expect(canAccess("front_desk", "/appointments/new")).toBe(true);
  expect(canAccess("admin", "/surgeries/new")).toBe(true);
  for (const role of ["front_desk", "nurse", "doctor"]) expect(canAccess(role, "/surgeries"), role).toBe(true);
  for (const role of ["front_desk", "doctor"]) expect(canAccess(role, "/appointments"), role).toBe(true);
  expect(canAccess("doctor", "/appointments/12")).toBe(true);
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
