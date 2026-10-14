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

/** Reset Demo empties every table: only where HMS_ALLOW_RESET=1, and never on production. */
export function resetAllowed(env: Env = process.env): boolean {
  return flagOn(env.HMS_ALLOW_RESET) && !isProductionMarked(env);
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
