import { expect, test } from "@playwright/test";
import { hashPassword, isGuessablePassword, passwordProblem, verifyPassword } from "../src/lib/passwords";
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
