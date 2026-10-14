import { expect, test } from "@playwright/test";
import {
  SECURITY_ACTIONS,
  SECURITY_CATEGORY_LABEL,
  actionsIn,
  changedFields,
  clientAddress,
  clientAgent,
  loginSaveEvents,
  specialtyFieldEvent,
  type LoginFields,
  type SecurityCategory,
} from "../src/lib/security-events";
import type { SpecialtyField } from "../src/lib/templates/specialty-fields";

/**
 * Security-event rules (P0-12, HMIS-019), as pure functions: which events one
 * save of a login writes, how masters changes are described, and what is kept
 * of a request. No page, no server, no database.
 */

const roleLabel = (r: string) => ({ front_desk: "Front Desk", nurse: "Nurse", admin: "Administrator" })[r] ?? r;

const login = (over: Partial<LoginFields> = {}): LoginFields => ({
  name: "Farhan Qureshi",
  username: "farhan",
  role: "front_desk",
  active: true,
  consultant: null,
  ...over,
});

test("a new login is one 'created' event, and it never carries the password", () => {
  const events = loginSaveEvents(null, login(), { passwordSet: true, ownAccount: false, roleLabel });
  expect(events.map((e) => e.action)).toEqual(["user.created"]);
  expect(events[0].summary).toBe("Created login Farhan Qureshi (farhan) as Front Desk");
  const password = events[0].changes.find((c) => c.field === "Password");
  expect(password).toEqual({ field: "Password", from: null, to: "Set by the administrator; to be changed at first sign-in" });
});

test("an edit writes one event per kind of change, and nothing when nothing changed", () => {
  const before = login();
  const opts = { passwordSet: false, ownAccount: false, roleLabel };
  expect(loginSaveEvents(before, login(), opts)).toEqual([]);
  expect(loginSaveEvents(before, login({ role: "nurse" }), opts).map((e) => e.action)).toEqual(["user.role_changed"]);
  expect(loginSaveEvents(before, login({ active: false }), opts).map((e) => e.action)).toEqual(["user.disabled"]);
  expect(loginSaveEvents(login({ active: false }), login(), opts).map((e) => e.action)).toEqual(["user.enabled"]);
  expect(loginSaveEvents(before, login({ name: "Farhan A. Qureshi" }), opts).map((e) => e.action)).toEqual(["user.updated"]);
  expect(loginSaveEvents(before, login(), { ...opts, passwordSet: true }).map((e) => e.action)).toEqual(["user.password_reset"]);

  const all = loginSaveEvents(before, login({ name: "F. Qureshi", role: "nurse", active: false }), { ...opts, passwordSet: true });
  expect(all.map((e) => e.action)).toEqual(["user.updated", "user.role_changed", "user.disabled", "user.password_reset"]);
  const role = all.find((e) => e.action === "user.role_changed");
  expect(role?.changes).toEqual([{ field: "Role", from: "Front Desk", to: "Nurse" }]);
});

test("a password set on one's own login is not described as a forced change", () => {
  const [e] = loginSaveEvents(login({ role: "admin" }), login({ role: "admin" }), { passwordSet: true, ownAccount: true, roleLabel });
  expect(e.action).toBe("user.password_reset");
  expect(e.summary).toMatch(/their own login/);
  expect(e.summary).not.toMatch(/must be changed/);
});

test("masters changes list each field's old and new value, booleans as Yes and No", () => {
  expect(changedFields({ name: "X-Ray", rate: 400 }, { name: "X-Ray", rate: 450 }, { name: "Name", rate: "Rate" })).toEqual([
    { field: "Rate", from: "400", to: "450" },
  ]);
  expect(changedFields(null, { name: "ECG", rate: 300 }, { name: "Name", rate: "Rate" })).toEqual([
    { field: "Name", from: null, to: "ECG" },
    { field: "Rate", from: null, to: "300" },
  ]);
  expect(changedFields({ s: false }, { s: true }, { s: "Performs surgery" })).toEqual([{ field: "Performs surgery", from: "No", to: "Yes" }]);
  expect(changedFields({ logo: "" }, { logo: null }, { logo: "Logo URL" })).toEqual([]);
});

test("a specialty field added, changed or moved is described as such", () => {
  const ef: SpecialtyField = { key: "sf_ef", label: "Ejection fraction", type: "number", unit: "%", required: false, active: true };
  const nyha: SpecialtyField = { key: "sf_nyha", label: "NYHA class", type: "select", options: ["I", "II"], required: true, active: true };
  const added = specialtyFieldEvent([ef], [ef, nyha], "Cardiology", null);
  expect(added?.created).toBe(true);
  expect(added?.summary).toBe('Added clinical field "NYHA class" to Cardiology notes');

  const changed = specialtyFieldEvent([ef], [{ ...ef, required: true }], "Cardiology", "sf_ef");
  expect(changed?.created).toBe(false);
  expect(changed?.changes).toEqual([{ field: "Required", from: "No", to: "Yes" }]);

  const moved = specialtyFieldEvent([ef, nyha], [nyha, ef], "Cardiology", "sf_nyha");
  expect(moved?.summary).toBe('Moved clinical field "NYHA class" on Cardiology notes');
  expect(moved?.changes).toEqual([{ field: "Position", from: "2", to: "1" }]);

  expect(specialtyFieldEvent([ef], [ef], "Cardiology", "sf_ef")).toBeNull();
});

test("only an address is kept from X-Forwarded-For, and the browser string is cut short", () => {
  expect(clientAddress("203.0.113.7, 10.0.0.1")).toBe("203.0.113.7");
  expect(clientAddress("2001:db8::1")).toBe("2001:db8::1");
  expect(clientAddress(null, "198.51.100.2")).toBe("198.51.100.2");
  expect(clientAddress("<script>alert(1)</script>")).toBeNull();
  expect(clientAddress(undefined)).toBeNull();
  expect(clientAgent("x".repeat(500))?.length).toBe(300);
  expect(clientAgent("  ")).toBeNull();
});

test("every event type belongs to exactly one filter on the Audit Log", () => {
  const all = Object.keys(SECURITY_CATEGORY_LABEL).flatMap((c) => actionsIn(c as SecurityCategory));
  expect(all.sort()).toEqual(Object.keys(SECURITY_ACTIONS).sort());
  expect(actionsIn("sign_in_refused")).toEqual(["sign_in.refused"]);
});
