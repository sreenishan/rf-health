/**
 * Deployment safeguards (HMIS-088, HMIS-158). Every dangerous convenience is
 * off unless this deployment's environment switches it on explicitly, and a
 * deployment marked as production refuses them even then:
 *
 *   HMS_ENV=production       this deployment holds real data. Reset Demo and
 *                            auto-seeding are refused and cookies are Secure,
 *                            whatever else is set. Vercel's production
 *                            deployment (VERCEL_ENV=production) counts too.
 *   HMS_ALLOW_RESET=1        Reset Demo (wipe every table and re-seed) is offered
 *                            to the administrator. Off by default, everywhere.
 *   HMS_PUBLIC_DEMO=1        this deployment is the public demo (owner decision,
 *                            14 Nov 2026): its data is demo data that anyone with
 *                            the link may change, reset every night by the
 *                            scheduled GET /api/cron/reset-demo. It is the one
 *                            exception to "production refuses Reset Demo": with
 *                            HMS_ALLOW_RESET=1 as well, a production-marked
 *                            deployment allows the reset. It also locks the
 *                            settings that could take the demo away from its
 *                            visitors (users, passwords, sign-in mode, hospital
 *                            profile, sign-in locks) and the manual Reset Demo
 *                            button, so only the schedule resets.
 *   HMS_ALLOW_SEED=1         an empty database is seeded with demo data on the
 *                            first request. Off by default: an empty database
 *                            shows "not set up" instead (npm run db:seed sets it
 *                            up deliberately).
 *   HMS_INSECURE_COOKIES=1   cookies without the Secure flag, for plain http on
 *                            another address (a LAN demo over http). Not needed
 *                            for http://localhost, where browsers accept Secure
 *                            cookies. Ignored on Vercel and on production.
 *
 * Pure functions of the environment (no server imports), so the rules are unit
 * tested across combinations and any module may ask.
 */

export type Env = Record<string, string | undefined>;

/** Only an explicit "1" (or "true") switches a convenience on. */
export function flagOn(value: string | undefined): boolean {
  const v = value?.trim().toLowerCase();
  return v === "1" || v === "true";
}

/** Marked as holding real data: HMS_ENV=production, or Vercel's production deployment. */
export function isProductionMarked(env: Env = process.env): boolean {
  return env.HMS_ENV?.trim().toLowerCase() === "production" || env.VERCEL_ENV?.trim() === "production";
}

/** The public demo (HMS_PUBLIC_DEMO=1): demo data for anyone with the link, reset nightly. */
export function isPublicDemo(env: Env = process.env): boolean {
  return flagOn(env.HMS_PUBLIC_DEMO);
}

/**
 * Reset Demo empties every table and seeds it again. Never without
 * HMS_ALLOW_RESET=1. Off production that flag is enough (as before). On a
 * production-marked deployment it is refused, unless the deployment is also
 * the public demo (HMS_PUBLIC_DEMO=1): there both flags together allow it, so
 * the nightly schedule can put the demo back. A production deployment holding
 * real data sets neither flag, and one flag alone never resets production.
 */
export function resetAllowed(env: Env = process.env): boolean {
  if (!flagOn(env.HMS_ALLOW_RESET)) return false;
  return !isProductionMarked(env) || isPublicDemo(env);
}

/**
 * The administrator's Reset Demo button (header, and the resetDemo action):
 * where reset is allowed, except on the public demo. There anyone can sign in
 * as the administrator with one click, so a button would let one visitor wipe
 * everyone else's work mid-session; the nightly schedule resets it instead.
 */
export function manualResetAllowed(env: Env = process.env): boolean {
  return resetAllowed(env) && !isPublicDemo(env);
}

/** Seeding an empty database from a request: only where HMS_ALLOW_SEED=1, and never on production. */
export function autoSeedAllowed(env: Env = process.env): boolean {
  return flagOn(env.HMS_ALLOW_SEED) && !isProductionMarked(env);
}

/**
 * Secure cookies (sent over HTTPS only) unless HMS_INSECURE_COOKIES=1 opts out
 * for plain http. Every Vercel deployment is https, and a production-marked
 * deployment never opts out, so the flag is ignored there.
 */
export function secureCookies(env: Env = process.env): boolean {
  return !(flagOn(env.HMS_INSECURE_COOKIES) && !env.VERCEL && !isProductionMarked(env));
}

/**
 * What a request does about the database's seed state: carry on, seed it now
 * (allowed, and empty), or show the "not set up" page (empty, not allowed).
 */
export function seedDecision(seeded: boolean, env: Env = process.env): "ready" | "seed" | "not-initialised" {
  if (seeded) return "ready";
  return autoSeedAllowed(env) ? "seed" : "not-initialised";
}
