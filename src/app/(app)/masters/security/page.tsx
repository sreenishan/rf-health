import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { eq, sql } from "drizzle-orm";
import { saveSecurity } from "@/app/actions/masters";
import { appUser, db, first } from "@/lib/db";
import { isDemoMode, requirePageAccess } from "@/lib/auth";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { resetAllowed, secureCookies } from "@/lib/deployment";
import { PASSWORD_RULE } from "@/lib/passwords";
import { FAILURE_WINDOW_MS, MAX_FAILURES } from "@/lib/sign-in-lock";
import { SubmitButton } from "@/components/ui/submit-button";
import { PageHeader, Panel } from "@/components/ui/panel";
import { MastersNav } from "../_lib/nav";

export const dynamic = "force-dynamic";

/** Sign-in settings: demo mode, the state of passwords, and the rules every sign-in follows. */
export default async function SecurityPage() {
  await requirePageAccess();
  await ensureSeeded();
  const demoMode = await isDemoMode();

  // Logins still on a password someone else chose (seeded, or set by an
  // administrator), and active logins with no password at all (HMIS-018).
  const counts = await db
      .select({
        mustChange: sql<number>`count(*) filter (where ${appUser.mustChangePassword} is true and ${appUser.passwordHash} is not null)::int`,
        noPassword: sql<number>`count(*) filter (where ${appUser.passwordHash} is null)::int`,
      })
      .from(appUser)
      .where(eq(appUser.active, true))
      .then(first);
  const mustChange = counts?.mustChange ?? 0;
  const noPassword = counts?.noPassword ?? 0;

  const option = (value: "on" | "off", title: string, body: string) => (
    <label className="flex cursor-pointer gap-[12px] rounded-[10px] border border-line bg-white p-[16px] has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
      <input type="radio" name="demoMode" value={value} defaultChecked={demoMode === (value === "on")} className="mt-[3px] accent-[var(--color-accent)]" />
      <span>
        <span className="block text-[14px] font-semibold text-ink">{title}</span>
        <span className="mt-[4px] block text-[13px] leading-[19px] text-ink-3">{body}</span>
      </span>
    </label>
  );

  const rule = (label: string, value: React.ReactNode) => (
    <li className="flex flex-col gap-[2px] py-[10px] sm:flex-row sm:justify-between sm:gap-[16px]">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span className="font-medium text-ink sm:text-right">{value}</span>
    </li>
  );

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/security" />

      <div className="grid max-w-[880px] gap-[20px]">
        <Panel title="Sign-in Mode">
          <form action={saveSecurity}>
            <div className="grid gap-[12px] md:grid-cols-2">
              {option(
                "on",
                "Demo mode",
                "One-click profiles on the login page and a role switcher in the header, for presentations. Passwords also work."
              )}
              {option(
                "off",
                "Passwords required",
                "Everyone signs in with a username and password. One-click sign-in and the role switcher are switched off, and everyone signed in with one click (you too, if you did) is signed out."
              )}
            </div>
            <div className="mt-[16px] flex items-center justify-between gap-[12px] border-t border-line pt-[16px]">
              <p className="text-[12.5px] text-ink-3">
                Currently: <span className="font-semibold text-ink">{demoMode ? "Demo mode" : "Passwords required"}</span>
              </p>
              <SubmitButton>
                <ShieldCheck size={15} strokeWidth={2} />
                Save Sign-in Mode
              </SubmitButton>
            </div>
          </form>
        </Panel>

        <Panel title="Passwords" bodyClassName="px-[20px] py-[12px]">
          <ul className="divide-y divide-line text-[13px]" data-password-status>
            {rule(
              "Must choose their own password",
              <span data-must-change-count={mustChange}>
                {mustChange === 0
                  ? "None"
                  : `${mustChange} active ${mustChange === 1 ? "login is" : "logins are"} still on a password set for them`}
              </span>
            )}
            {rule(
              "No password set",
              noPassword === 0
                ? "None"
                : `${noPassword} active ${noPassword === 1 ? "login" : "logins"}: one-click sign-in only, until a password is set`
            )}
          </ul>
          <p className="pb-[6px] pt-[8px] text-[12.5px] leading-[18px] text-ink-3">
            A password set at setup or by an administrator must be replaced by the user at their next password sign-in.
            Set or reset passwords in{" "}
            <Link href="/masters/users" className="font-medium text-accent hover:underline">
              Users &amp; Roles
            </Link>
            .
          </p>
        </Panel>

        <Panel title="Rules in Force" bodyClassName="px-[20px] py-[12px]">
          <ul className="divide-y divide-line text-[13px]">
            {rule("Session length", "12 hours, then sign in again")}
            {rule("Password rule", PASSWORD_RULE)}
            {rule("Passwords set for someone", "Changed by the user at their next sign-in")}
            {rule("Password storage", "Salted scrypt hash, never shown")}
            {rule(
              "Sign-in lock",
              `${MAX_FAILURES} unsuccessful attempts in ${FAILURE_WINDOW_MS / 60_000} minutes lock a username for that long; a new password or Clear sign-in lock in Users & Roles ends it`
            )}
            {rule("Screen access", "Each role opens its own menu; Administrator opens all")}
            {rule("Session cookie", secureCookies() ? "Secure: sent over HTTPS only" : "Also sent over plain http on this deployment")}
            {rule("Reset Demo", resetAllowed() ? "Available on this deployment" : "Switched off on this deployment")}
            {rule(
              "Security events",
              <Link href="/audit?view=security" className="text-accent hover:underline">
                Recorded in the Audit Log
              </Link>
            )}
          </ul>
        </Panel>
      </div>
    </>
  );
}
