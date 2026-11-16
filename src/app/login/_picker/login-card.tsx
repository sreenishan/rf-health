import { AlertCircle, Lock, LogIn } from "lucide-react";
import { signIn } from "@/app/actions/session";
import { SubmitButton } from "@/components/ui/submit-button";
import { RoleChips, type RoleGroup } from "./role-chips";

/** The RF Health logo, used as supplied, on a white tile with a hairline edge. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-brand-line bg-white"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/rf-health-mark.png" alt="" width={size} height={size} style={{ width: size, height: size }} />
    </span>
  );
}

/**
 * The sign-in card: the product's mark and name (with a DEMO pill in demo
 * mode), the welcome, quick sign-in by role (demo mode only), then the
 * username and password form and a quiet footer line. Presentation only:
 * every action, label and condition is the page's, passed in as props.
 *
 * With demo mode off the card is the password form alone: no chips, no
 * dropdowns, and no staff directory sent to the browser.
 */
export function LoginCard({
  demoMode,
  groups,
  error,
  lastUsername,
}: {
  demoMode: boolean;
  groups: RoleGroup[];
  error?: string;
  lastUsername?: string;
}) {
  return (
    <section
      data-login-card
      aria-labelledby="login-title"
      className="w-full max-w-[480px] rounded-[20px] border border-brand-line bg-white px-[20px] py-[24px] shadow-[0_1px_2px_rgb(15_29_43/0.04),0_16px_40px_-20px_rgb(15_29_43/0.18)] sm:px-[36px] sm:py-[32px] h-760:py-[22px]"
    >
      {/* ── Product ─────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-[12px]">
        <BrandMark size={40} />
        <div className="min-w-0 flex-1 leading-none">
          <p className="text-[16px] font-bold tracking-[0.06em] text-brand-navy">RF HEALTH</p>
          <p className="mt-[5px] text-[12px] font-medium text-brand-ink-2">Hospital Management System</p>
        </div>
        {demoMode && (
          <span className="shrink-0 rounded-full border border-warn-border bg-warn-soft px-[9px] py-[3px] text-[11px] font-bold tracking-[0.1em] text-warn">
            DEMO
          </span>
        )}
      </div>

      {/* ── Welcome ─────────────────────────────────────────────────────── */}
      <h1
        id="login-title"
        className="mt-[24px] text-[28px] font-semibold leading-[1.15] tracking-[-0.025em] text-brand-navy h-760:mt-[18px] h-760:text-[24px]"
      >
        Welcome back
      </h1>
      <p className="mt-[6px] text-[14px] leading-[22px] text-brand-ink-2">Sign in to your account to continue.</p>

      {error === "invalid" && (
        <p
          role="alert"
          className="mt-[16px] flex items-start gap-[10px] rounded-[12px] border border-critical-border bg-critical-soft px-[14px] py-[10px] text-[13px] font-medium leading-[20px] text-critical"
        >
          <AlertCircle size={16} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0" />
          That username and password do not match. Check them and try again.
        </p>
      )}

      {/* ── Quick sign-in (demo mode) ───────────────────────────────────── */}
      {demoMode && groups.length > 0 && (
        <div className="mt-[22px] h-760:mt-[16px]">
          <p className="mb-[10px] text-[12px] font-semibold uppercase tracking-[0.08em] text-brand-ink-2">
            Quick sign-in · pick a role
          </p>
          <RoleChips groups={groups} />
          <noscript>
            <p className="mt-[10px] text-[13px] text-brand-ink-2">
              Quick sign-in needs JavaScript. Sign in with your username and password below.
            </p>
          </noscript>
          <div aria-hidden className="mt-[22px] flex items-center gap-[12px] text-[12px] text-brand-ink-3 h-760:mt-[16px]">
            <span className="h-px flex-1 bg-brand-line" />
            or use your username and password
            <span className="h-px flex-1 bg-brand-line" />
          </div>
        </div>
      )}

      <div className={demoMode ? "mt-[16px]" : "mt-[24px]"}>
        <PasswordForm username={lastUsername} />
      </div>

      <p className="mt-[20px] flex items-center justify-center gap-[8px] border-t border-brand-line pt-[16px] text-center text-[12px] text-brand-ink-2 h-760:mt-[14px] h-760:pt-[12px]">
        <Lock size={12} strokeWidth={2.25} aria-hidden className="shrink-0 text-brand-accent" />
        {demoMode
          ? "Demo environment with fictional patients · Sessions end after 12 hours"
          : "Secure access to your healthcare workspace · Sessions end after 12 hours"}
      </p>
    </section>
  );
}

/** Username and password. Plain HTML form posting to the signIn action; works without JavaScript. */
export function PasswordForm({ username }: { username?: string }) {
  const input =
    "login-focus h-[44px] w-full rounded-[10px] border border-brand-field bg-white px-[14px] text-[15px] text-brand-ink shadow-[0_1px_2px_rgb(15_29_43/0.04)] placeholder:text-brand-ink-3 hover:border-brand-field-hover focus:border-brand-accent focus:outline-none lg:text-[14px] h-760:h-[40px]";
  const label = "mb-[6px] block text-[13px] font-medium text-brand-ink-2";
  return (
    <form action={signIn} className="grid gap-[14px] h-760:gap-[10px]">
      <label className="block">
        <span className={label}>Username</span>
        <input
          name="username"
          required
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={username}
          className={input}
        />
      </label>
      <label className="block">
        <span className={label}>Password</span>
        <input name="password" type="password" required autoComplete="current-password" className={input} />
      </label>
      <SubmitButton
        unstyled
        className="login-focus mt-[4px] inline-flex h-[46px] w-full items-center justify-center gap-[8px] rounded-[10px] bg-brand-accent px-[20px] text-[15px] font-semibold text-white shadow-[0_1px_2px_rgb(15_29_43/0.08)] hover:bg-accent-hover h-760:h-[42px]"
      >
        <LogIn size={16} strokeWidth={2} aria-hidden />
        Sign In
      </SubmitButton>
    </form>
  );
}
