import { KeyRound, MousePointerClick } from "lucide-react";
import { eq, sql } from "drizzle-orm";
import { saveSecurity } from "@/app/actions/masters";
import { appUser, db, first } from "@/lib/db";
import { isDemoMode, requirePageAccess } from "@/lib/auth";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { isPublicDemo, manualResetAllowed, resetAllowed, secureCookies } from "@/lib/deployment";
import { LockedFieldset, PublicDemoLockNotice } from "@/components/public-demo-lock";
import { PASSWORD_RULE } from "@/lib/passwords";
import { FAILURE_WINDOW_MS, MAX_FAILURES } from "@/lib/sign-in-lock";
import { cn } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { TextLink } from "@/components/ui/card";
import { Panel } from "@/components/ui/panel";
import { MastersNav } from "../_lib/nav";
import { MastersHeader } from "../_lib/section";
import { SignInModeSubmit } from "./sign-in-mode-submit";

export const dynamic = "force-dynamic";

/**
 * Sign-in settings: demo mode, the state of passwords, and the rules every sign-in follows.
 *
 * The Sign-in Mode form (its two radios named demoMode, its action, its Save Sign-in Mode button), the
 * "Currently:" line, the Passwords list (data-password-status, data-must-change-count) and the Rules in Force
 * list (one <li> per rule, the label then the value) are as before, with one approved change (owner decision
 * D-43 A): switching demo mode on asks once, inline, before it is saved (sign-in-mode-submit.tsx).
 */
export default async function SecurityPage() {
  await requirePageAccess();
  await ensureSeeded();
  const demoMode = await isDemoMode();
  // The public demo locks the sign-in mode (saveSecurity refuses it there).
  const locked = isPublicDemo();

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

  /** One sign-in mode as a choice card: the radio, the title and its consequence, a decorative icon tile. */
  const option = (value: "on" | "off", title: string, body: string, icon: React.ReactNode) => (
    <label className="group flex cursor-pointer gap-[12px] rounded-card border border-line bg-surface p-[16px] shadow-card hover:border-line-2 has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:checked]:shadow-none">
      <input
        type="radio"
        name="demoMode"
        value={value}
        defaultChecked={demoMode === (value === "on")}
        className="mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-card-title font-semibold text-ink">{title}</span>
        <span className="mt-[4px] block text-body-sm text-ink-3 group-has-[:checked]:text-ink-2">{body}</span>
      </span>
      <span
        aria-hidden
        className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control border border-line bg-surface-3 text-ink-3 group-has-[:checked]:border-accent-border group-has-[:checked]:bg-surface group-has-[:checked]:text-accent [&_svg]:h-[16px] [&_svg]:w-[16px]"
      >
        {icon}
      </span>
    </label>
  );

  /** One label/value line of a list: the label on the left, the fact on the right (stacked on a phone). */
  const rule = (label: string, value: React.ReactNode, tone: "default" | "warn" = "default") => (
    <li className="flex flex-col gap-[2px] py-[10px] sm:flex-row sm:items-baseline sm:justify-between sm:gap-[16px]">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span className={cn("font-medium sm:text-right", tone === "warn" ? "text-warn" : "text-ink")}>{value}</span>
    </li>
  );

  return (
    <>
      <MastersHeader
        section="/masters/security"
        subtitle="Sign-in mode, the state of passwords and the rules every sign-in follows"
      />
      <MastersNav active="/masters/security" />

      <div className="grid max-w-[880px] gap-[20px]">
        <Panel title="Sign-in Mode">
          {locked && <PublicDemoLockNotice className="mb-[16px]" />}
          <form action={saveSecurity}>
            <LockedFieldset locked={locked}>
            <div className="grid gap-[12px] md:grid-cols-2">
              {option(
                "on",
                "Demo mode",
                "One-click profiles on the login page and a role switcher in the header, for presentations. Passwords also work.",
                <MousePointerClick strokeWidth={2} />
              )}
              {option(
                "off",
                "Passwords required",
                "Everyone signs in with a username and password. One-click sign-in and the role switcher are switched off, and everyone signed in with one click (you too, if you did) is signed out.",
                <KeyRound strokeWidth={2} />
              )}
            </div>
            <div className="mt-[16px] flex flex-wrap items-center justify-between gap-[12px] border-t border-line pt-[16px]">
              <p className="flex flex-wrap items-center gap-[8px] text-label text-ink-3">
                Currently:{" "}
                <StatusPill tone={demoMode ? "warn" : "ok"}>{demoMode ? "Demo mode" : "Passwords required"}</StatusPill>
              </p>
              {/* D-43: switching demo mode on asks once, inline (Confirm or Back); every other save sends at once. */}
              <SignInModeSubmit demoMode={demoMode} />
            </div>
            </LockedFieldset>
          </form>
        </Panel>

        <Panel title="Passwords" bodyClassName="px-gutter py-[8px]">
          <ul className="divide-y divide-line text-body-sm" data-password-status>
            {rule(
              "Must choose their own password",
              <span data-must-change-count={mustChange}>
                {mustChange === 0
                  ? "None"
                  : `${mustChange} active ${mustChange === 1 ? "login is" : "logins are"} still on a password set for them`}
              </span>,
              mustChange === 0 ? "default" : "warn"
            )}
            {rule(
              "No password set",
              noPassword === 0
                ? "None"
                : `${noPassword} active ${noPassword === 1 ? "login" : "logins"}: one-click sign-in only, until a password is set`,
              noPassword === 0 ? "default" : "warn"
            )}
          </ul>
          <p className="border-t border-line pb-[6px] pt-[10px] text-caption text-ink-3">
            A password set at setup or by an administrator must be replaced by the user at their next password sign-in.
            Set or reset passwords in{" "}
            <TextLink href="/masters/users">Users &amp; Roles</TextLink>
            .
          </p>
        </Panel>

        <Panel title="Rules in Force" bodyClassName="px-gutter py-[8px]">
          <ul className="divide-y divide-line text-body-sm">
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
            {rule(
              "Reset Demo",
              locked
                ? resetAllowed()
                  ? "Nightly, by the schedule: no Reset Demo button on the public demo"
                  : "Switched off on this deployment"
                : manualResetAllowed()
                  ? "Available on this deployment"
                  : "Switched off on this deployment"
            )}
            {rule(
              "Security events",
              <TextLink href="/audit?view=security">Recorded in the Audit Log</TextLink>
            )}
          </ul>
        </Panel>
      </div>
    </>
  );
}
