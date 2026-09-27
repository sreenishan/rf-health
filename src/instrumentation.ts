/**
 * The hospital runs on India Standard Time. Vercel's servers run on UTC and
 * reserve the TZ variable, so the zone is pinned here, before any request.
 */
export function register() {
  process.env.TZ = "Asia/Kolkata";
}
