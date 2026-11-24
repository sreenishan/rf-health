import { AlertCircle, Lock, LogIn, User } from "lucide-react";
import { signIn } from "@/app/actions/session";
import { SubmitButton } from "@/components/ui/submit-button";
import { RoleChips, type RoleGroup } from "./role-chips";
import { PasswordInput } from "./password-input";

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
      className="login-card w-full max-w-[580px] rounded-[20px] border border-login-line bg-white px-[18px] py-[22px] sm:rounded-[24px] sm:px-[40px] sm:py-[36px] lg:px-[32px] xl:px-[40px] h-900:py-[26px] h-760:py-[22px]"
    >
      {/* ── Product ─────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-[12px]">
        <span className="hidden sm:block">
          <BrandMark size={48} />
        </span>
        <div className="min-w-0 flex-1 leading-none">
          <p className="text-[17px] font-bold tracking-[0.04em] text-login-navy sm:text-[19px]">RF HEALTH</p>
          <p className="mt-[5px] text-[12px] font-medium text-login-ink-2">Hospital Management System</p>
        </div>
        {demoMode && (
          <span className="shrink-0 rounded-full border border-login-blue-border bg-login-blue-soft px-[12px] py-[5px] text-[11px] font-bold tracking-[0.08em] text-login-blue sm:px-[14px] sm:py-[6px] sm:text-[12px]">
            DEMO
          </span>
        )}
      </div>

      {/* ── Welcome ─────────────────────────────────────────────────────── */}
      <h1
        id="login-title"
        className="mt-[28px] text-[clamp(28px,2.2vw,34px)] font-bold leading-[1.15] tracking-[-0.025em] text-login-navy h-900:mt-[20px] h-760:mt-[18px] h-760:text-[26px]"
      >
        Welcome back
      </h1>
      <p className="mt-[8px] text-[16px] leading-[24px] text-login-ink-2">Sign in to your account to continue.</p>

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
        <div className="mt-[22px] h-900:mt-[18px] h-760:mt-[16px]">
          <p className="mb-[12px] text-[12px] font-semibold uppercase tracking-[0.14em] text-login-ink-2">
            Quick sign-in · pick a role
          </p>
          <RoleChips groups={groups} />
          <noscript>
            <p className="mt-[10px] text-[13px] text-brand-ink-2">
              Quick sign-in needs JavaScript. Sign in with your username and password below.
            </p>
          </noscript>
          <div aria-hidden className="mt-[22px] flex items-center gap-[12px] text-[12px] text-login-ink-3 h-900:mt-[16px] h-760:mt-[14px]">
            <span className="h-px flex-1 bg-login-line" />
            or use your username and password
            <span className="h-px flex-1 bg-login-line" />
          </div>
        </div>
      )}

      <div className={demoMode ? "mt-[16px]" : "mt-[24px]"}>
        <PasswordForm username={lastUsername} />
      </div>

      <p className="mt-[20px] h-900:mt-[16px] flex items-center justify-center gap-[8px] border-t border-login-line pt-[16px] text-center text-[12px] text-login-ink-2 h-760:mt-[14px] h-760:pt-[12px]">
        <Lock size={12} strokeWidth={2.25} aria-hidden className="shrink-0 text-login-ok" />
        {demoMode
          ? "Demo environment with fictional patients · Sessions end after 12 hours"
          : "Secure access to your healthcare workspace · Sessions end after 12 hours"}
      </p>
    </section>
  );
}

/**
 * Username and password. Plain HTML form posting to the signIn action; works
 * without JavaScript (the show/hide toggle is the only client part). Each
 * field keeps a real label (visually hidden; the placeholder and icon show it
 * on screen), so assistive technology and the end-to-end tests find it by name.
 */
export function PasswordForm({ username }: { username?: string }) {
  const input =
    "login-input login-focus h-[52px] h-900:h-[46px] w-full rounded-[14px] border border-login-field bg-white pl-[48px] pr-[14px] text-[16px] text-login-ink placeholder:text-login-ink-3 hover:border-login-field-hover focus:outline-none h-760:h-[46px]";
  const icon = "pointer-events-none absolute left-[16px] top-1/2 -translate-y-1/2 text-login-ink-2";
  return (
    <form action={signIn} className="grid gap-[14px] h-760:gap-[10px]">
      <div className="relative">
        <label htmlFor="login-username" className="sr-only">
          Username
        </label>
        <User size={18} strokeWidth={1.8} aria-hidden className={icon} />
        <input
          id="login-username"
          name="username"
          required
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Username"
          defaultValue={username}
          className={input}
        />
      </div>
      <div className="relative">
        <label htmlFor="login-password" className="sr-only">
          Password
        </label>
        <Lock size={18} strokeWidth={1.8} aria-hidden className={icon} />
        <PasswordInput id="login-password" className={`${input} pr-[52px]`} />
      </div>
      <SubmitButton
        unstyled
        className="login-submit login-focus mt-[6px] inline-flex h-[54px] h-900:h-[48px] w-full items-center justify-center gap-[10px] rounded-[14px] px-[20px] text-[16px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-70 h-760:h-[46px]"
      >
        <LogIn size={18} strokeWidth={2} aria-hidden />
        Sign In
      </SubmitButton>
    </form>
  );
}
