import { expect, test } from "@playwright/test";
import {
  autoSeedAllowed,
  flagOn,
  isProductionMarked,
  resetAllowed,
  secureCookies,
  seedDecision,
} from "../src/lib/deployment";

/**
 * Explicit environment safeguards (P0-11: HMIS-088, HMIS-158), as pure rules
 * over an environment. No page, no server, no database.
 *
 * Every dangerous convenience is off unless switched on explicitly, and a
 * production-marked deployment (HMS_ENV=production, or Vercel production)
 * refuses it even then.
 */

test("only an explicit 1 or true switches a flag on", () => {
  for (const v of ["1", "true", "TRUE", " 1 "]) expect(flagOn(v), v).toBe(true);
  for (const v of [undefined, "", "0", "false", "yes", "on", "2"]) expect(flagOn(v), String(v)).toBe(false);
});

test("production is HMS_ENV=production or Vercel's production deployment, nothing else", () => {
  expect(isProductionMarked({})).toBe(false);
  expect(isProductionMarked({ HMS_ENV: "production" })).toBe(true);
  expect(isProductionMarked({ HMS_ENV: "Production " })).toBe(true);
  expect(isProductionMarked({ VERCEL_ENV: "production" })).toBe(true);
  expect(isProductionMarked({ HMS_ENV: "demo" })).toBe(false);
  expect(isProductionMarked({ VERCEL: "1", VERCEL_ENV: "preview" })).toBe(false);
});

test("Reset Demo is refused without HMS_ALLOW_RESET, everywhere", () => {
  // The old rule allowed it anywhere but Vercel production; now no flag means no reset.
  expect(resetAllowed({})).toBe(false);
  expect(resetAllowed({ VERCEL: "1", VERCEL_ENV: "preview" })).toBe(false);
  expect(resetAllowed({ HMS_ENV: "demo" })).toBe(false);
  expect(resetAllowed({ HMS_ALLOW_RESET: "0" })).toBe(false);
  expect(resetAllowed({ HMS_ALLOW_RESET: "1" })).toBe(true);
  expect(resetAllowed({ HMS_ALLOW_RESET: "1", VERCEL: "1", VERCEL_ENV: "preview" })).toBe(true);
});

test("Reset Demo is refused on a production-marked deployment even with the flag", () => {
  expect(resetAllowed({ HMS_ALLOW_RESET: "1", HMS_ENV: "production" })).toBe(false);
  expect(resetAllowed({ HMS_ALLOW_RESET: "1", VERCEL: "1", VERCEL_ENV: "production" })).toBe(false);
});

test("an empty database is seeded from a request only with HMS_ALLOW_SEED, never on production", () => {
  expect(autoSeedAllowed({})).toBe(false);
  expect(autoSeedAllowed({ HMS_ALLOW_SEED: "1" })).toBe(true);
  expect(autoSeedAllowed({ HMS_ALLOW_SEED: "1", HMS_ENV: "production" })).toBe(false);
  expect(autoSeedAllowed({ HMS_ALLOW_SEED: "1", VERCEL_ENV: "production" })).toBe(false);
  // The reset flag does not allow seeding, nor the other way round.
  expect(autoSeedAllowed({ HMS_ALLOW_RESET: "1" })).toBe(false);
  expect(resetAllowed({ HMS_ALLOW_SEED: "1" })).toBe(false);
});

test("what a request does with the database: carry on, seed, or show the not-set-up page", () => {
  expect(seedDecision(true, {})).toBe("ready");
  expect(seedDecision(true, { HMS_ENV: "production" })).toBe("ready");
  expect(seedDecision(false, {})).toBe("not-initialised");
  expect(seedDecision(false, { HMS_ALLOW_SEED: "1" })).toBe("seed");
  // An empty production-flagged database is never seeded (HMIS-158 acceptance).
  expect(seedDecision(false, { HMS_ALLOW_SEED: "1", HMS_ENV: "production" })).toBe("not-initialised");
  expect(seedDecision(false, { HMS_ALLOW_SEED: "1", VERCEL_ENV: "production" })).toBe("not-initialised");
});

test("cookies are Secure by default; only local plain http may opt out", () => {
  expect(secureCookies({})).toBe(true);
  expect(secureCookies({ HMS_SECURE_COOKIES: "1" })).toBe(true);
  expect(secureCookies({ HMS_INSECURE_COOKIES: "1" })).toBe(false);
  // Never on Vercel (always https) or a production-marked deployment.
  expect(secureCookies({ HMS_INSECURE_COOKIES: "1", VERCEL: "1" })).toBe(true);
  expect(secureCookies({ HMS_INSECURE_COOKIES: "1", HMS_ENV: "production" })).toBe(true);
  expect(secureCookies({ HMS_INSECURE_COOKIES: "1", VERCEL_ENV: "production" })).toBe(true);
});
