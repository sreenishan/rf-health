import { isProductionMarked } from "@/lib/deployment";
import { passwordProblem } from "@/lib/passwords";

/**
 * The password seeded logins start with (HMIS-018). It comes from the
 * environment of whoever seeds, HMS_SEED_PASSWORD, and is never written in the
 * code. Every login that gets it must choose its own at its first password
 * sign-in (app_user.must_change_password).
 *
 * Unset: seeded logins get no password at all. One-click sign-in (demo mode)
 * still works, and the administrator sets each login's password in Masters,
 * Users & Roles. A value that does not meet the password rule is refused before
 * anything is written, rather than seeding a weak shared password.
 *
 * Never on a production-marked deployment (HMS_ENV=production): there every
 * login, the fixed "admin" included, would share one password that whoever
 * knows it could claim first. Production seeds without passwords.
 */
export function seedPassword(env: Record<string, string | undefined> = process.env): string | null {
  const value = env.HMS_SEED_PASSWORD ?? "";
  if (!value) return null;
  if (isProductionMarked(env)) {
    throw new Error(
      "HMS_SEED_PASSWORD is refused on a production deployment (HMS_ENV=production). Seed without it, then set each login's password in Masters, Users & Roles. Nothing was seeded."
    );
  }
  const problem = passwordProblem(value);
  if (problem) throw new Error(`HMS_SEED_PASSWORD is not accepted. ${problem} Nothing was seeded.`);
  return value;
}

/** "Dr. Ramesh Varma" → "ramesh"; the administrator is always "admin". */
export function usernameFor(name: string, role: string): string {
  if (role === "admin") return "admin";
  return name
    .replace(/^(Dr|Sr)\.\s+/, "")
    .split(/\s+/)[0]
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}
