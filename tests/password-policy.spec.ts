import { expect, test } from "@playwright/test";
import {
  hashPassword,
  isGuessablePassword,
  passwordProblem,
  passwordsRequiredProblem,
  verifyPassword,
} from "../src/lib/passwords";
import { seedPassword } from "../src/lib/seed/credentials";

/**
 * Credentials hygiene (P0-9: HMIS-018, HMIS-150), as pure rules: the password
 * rule, and where the seed password comes from. No page, no server, no
 * database.
 */

test("a new password needs 10 characters, letters and numbers", () => {
  expect(passwordProblem("short1")).toMatch(/at least 10 characters/);
  expect(passwordProblem("Abcd12345")).toMatch(/at least 10 characters/);
  expect(passwordProblem("onlyletterspassword")).toMatch(/letters and numbers/);
  expect(passwordProblem("12345678901234")).toMatch(/letters and numbers/);
  expect(passwordProblem(`a1${"x".repeat(127)}`)).toMatch(/at most 128 characters/);
  expect(passwordProblem("Tamarind-41-Ghat")).toBeNull();
  expect(passwordProblem("monsoon 7 harbour lights")).toBeNull();
});

test("common passwords and their usual variations are refused", () => {
  for (const p of [
    "Password@123",
    "password1234",
    "Welcome@2026",
    "admin@12345",
    "Hospital@2026",
    "2026hospital",
    "Qwerty@12345",
    "abcd@123456",
    "iloveyou123",
    "1q2w3e4r5t",
    "a123456789",
    "123456789ab",
    "aaaa1111aa",
    "ab12ab12ab12",
    "Rapdfly@2030",
    "rfhospital2031",
  ]) {
    expect(isGuessablePassword(p), p).toBe(true);
    expect(passwordProblem(p), p).toMatch(/too common or too simple/);
  }
  for (const p of ["Tamarind-41-Ghat", "Kestrel9Lagoon", "blue-Teapot-88-rain"]) {
    expect(isGuessablePassword(p), p).toBe(false);
  }
});

test("common passwords spelt with look-alike characters are refused too", () => {
  for (const p of [
    "P@ssw0rd1234",
    "Passw0rd@123",
    "Adm1n@123456",
    "Welc0me@2026",
    "Pa55word2026",
    "@dmin-202699",
    "2026-H0sp1tal",
    "L3tme1n@2026",
    "W3lc0me!2026",
    "Pa$$w0rd!234",
    "S3cr3t@12345",
    "H3ll0-2026-11",
  ]) {
    expect(isGuessablePassword(p), p).toBe(true);
    expect(passwordProblem(p), p).toMatch(/too common or too simple/);
  }
  // Look-alikes in a password that is not a common word stay allowed.
  for (const p of ["T@marind-41-Gh4t", "K3strel9Lag00n", "m0nsoon-7-harb0ur"]) {
    expect(isGuessablePassword(p), p).toBe(false);
  }
});

test("a password containing the username or the person's name is refused", () => {
  const who = { username: "sujatha", name: "Sujatha Kumari" };
  expect(passwordProblem("Sujatha-Ward-91", who)).toMatch(/username or the person's name/);
  expect(passwordProblem("ward91-kumari-x", who)).toMatch(/username or the person's name/);
  expect(passwordProblem("Tamarind-41-Ghat", who)).toBeNull();
  // Titles are not names: "Dr." does not block passwords with "dr" in them.
  expect(passwordProblem("drizzle-41-Ghat", { username: "ramesh", name: "Dr. Ramesh Varma" })).toBeNull();
  expect(passwordProblem("Varma-house-2026", { username: "ramesh", name: "Dr. Ramesh Varma" })).toMatch(/person's name/);
});

test("hashes are salted and verify only the same password", async () => {
  const a = await hashPassword("Tamarind-41-Ghat");
  const b = await hashPassword("Tamarind-41-Ghat");
  expect(a).not.toBe(b);
  expect(a).not.toContain("Tamarind");
  expect(await verifyPassword("Tamarind-41-Ghat", a)).toBe(true);
  expect(await verifyPassword("Tamarind-41-ghat", a)).toBe(false);
  expect(await verifyPassword("anything", null)).toBe(false);
});

test("the seed password comes only from HMS_SEED_PASSWORD, and must meet the rule", () => {
  // Unset: seeded logins get no password at all (one-click and an administrator set them).
  expect(seedPassword({})).toBeNull();
  expect(seedPassword({ HMS_SEED_PASSWORD: "" })).toBeNull();
  expect(seedPassword({ HMS_SEED_PASSWORD: "Tamarind-41-Ghat" })).toBe("Tamarind-41-Ghat");
  // A weak shared password is refused before anything is seeded.
  expect(() => seedPassword({ HMS_SEED_PASSWORD: "Welcome@2026" })).toThrow(/HMS_SEED_PASSWORD is not accepted/);
  expect(() => seedPassword({ HMS_SEED_PASSWORD: "short1" })).toThrow(/at least 10 characters/);
});

test("a production-marked deployment never seeds a shared password", () => {
  for (const env of [{ HMS_ENV: "production" }, { VERCEL_ENV: "production" }, { HMS_ENV: "Production " }]) {
    expect(() => seedPassword({ ...env, HMS_SEED_PASSWORD: "Tamarind-41-Ghat" })).toThrow(
      /HMS_SEED_PASSWORD is refused on a production deployment/
    );
    // Without one, production seeds logins with no password.
    expect(seedPassword(env)).toBeNull();
  }
  expect(seedPassword({ HMS_ENV: "demo", HMS_SEED_PASSWORD: "Tamarind-41-Ghat" })).toBe("Tamarind-41-Ghat");
  expect(seedPassword({ VERCEL_ENV: "preview", HMS_SEED_PASSWORD: "Tamarind-41-Ghat" })).toBe("Tamarind-41-Ghat");
});

test("demo mode goes off only while an active administrator can sign in with a password", () => {
  const admin = { name: "Hospital Administrator", username: "admin" };
  expect(passwordsRequiredProblem([{ ...admin, hasPassword: true }])).toBeNull();
  // One administrator with a password is enough.
  expect(
    passwordsRequiredProblem([
      { ...admin, hasPassword: false },
      { name: "Anita Rao", username: "anita", hasPassword: true },
    ])
  ).toBeNull();
  // No administrator with a password: refused, naming the logins to set first.
  const refused = passwordsRequiredProblem([
    { ...admin, hasPassword: false },
    { name: "Anita Rao", username: "anita", hasPassword: false },
  ]);
  expect(refused).toMatch(/^Demo mode is still on\. No active administrator login has a password/);
  expect(refused).toContain("Hospital Administrator (admin), Anita Rao (anita)");
  expect(refused).toContain("Users & Roles");
  // A password without a username cannot be used to sign in either.
  expect(passwordsRequiredProblem([{ name: "Hospital Administrator", username: null, hasPassword: true }])).toContain(
    "Hospital Administrator (no username)"
  );
  expect(passwordsRequiredProblem([])).toContain("an administrator login");
});
