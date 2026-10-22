import type { ReactNode } from "react";
import { AlertCircle, ChevronDown, KeyRound, Lock, LogIn } from "lucide-react";
import { signIn } from "@/app/actions/session";
import { SubmitButton } from "@/components/ui/submit-button";
import { UserPicker, type PickerUser } from "../user-picker";

/**
 * The sign-in page's right panel: welcome, profile picker (demo mode), the
 * username and password form, and the security footer. Presentation only:
 * every action, label and condition is the page's, passed in as props.
 *
 * Desktop (lg and up) never shows a scrollbar down to a 600px window. The
 * height steps from globals.css shed, in order: role descriptions (in the
 * picker), the eyebrow, the paragraph and the footer. The heading, every
 * profile card and the username and password action always stay. Opening the
 * password form also sheds the paragraph, descriptions and footer, so it never
 * brings a scrollbar back. Below lg the panel scrolls with the document.
 */
export function LoginRightPanel({
  demoMode,
  profiles,
  error,
  lastUsername,
  mobileAside,
}: {
  demoMode: boolean;
  profiles: PickerUser[];
  error?: string;
  lastUsername?: string;
  /** Shown below the picker on phones and tablets only (the hospital card). */
  mobileAside?: ReactNode;
}) {
  return (
    <section
      data-login-picker
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-white px-[20px] py-[28px] sm:px-[40px] sm:py-[40px] lg:px-[28px] xl:px-[64px] xl:py-[44px] h-860:py-[24px] h-680:py-[16px] h-600:py-[12px]"
    >
      <div className="mx-auto flex min-h-0 w-full max-w-[720px] flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col lg:justify-center">
          {/* ── Welcome ─────────────────────────────────────────────────── */}
          <div className="shrink-0">
            <p className="flex items-center gap-[10px] text-[13px] font-semibold text-brand-accent h-680:hidden">
              <span aria-hidden className="h-[2px] w-[18px] rounded-full bg-[#20c6b7]" />
              Welcome back
            </p>
            <h1 className="mt-[8px] text-[28px] font-semibold leading-[1.15] tracking-[-0.025em] text-brand-navy sm:text-[32px] xl:text-[34px] h-860:mt-[6px] h-860:text-[28px] h-760:text-[26px] h-680:mt-0 h-680:text-[22px]">
              {demoMode ? "Select your workspace" : "Sign in"}
            </h1>
            <p className="mt-[10px] text-[15px] leading-[22px] text-brand-ink-2 h-860:mt-[6px] h-860:text-[14px] h-680:hidden lg:[main:has(details[open])_&]:hidden">
              {demoMode ? (
                <>
                  Choose a profile to continue to RF Health.
                  <span className="font-medium text-brand-ink-2"> {profiles.length} profiles available.</span>
                </>
              ) : (
                "Use your RF Health username and password."
              )}
            </p>
          </div>

          {error === "invalid" && (
            <p
              role="alert"
              className="mt-[16px] flex shrink-0 items-start gap-[10px] rounded-[12px] border border-critical-border bg-critical-soft px-[14px] py-[10px] text-[13px] font-medium leading-[20px] text-critical h-680:mt-[10px] h-680:py-[8px]"
            >
              <AlertCircle size={16} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0" />
              That username and password do not match. Check them and try again.
            </p>
          )}

          {demoMode ? (
            <>
              <div className="mt-[24px] flex min-h-0 flex-col h-860:mt-[18px] h-760:mt-[14px] h-680:mt-[10px]">
                <UserPicker users={profiles} />
              </div>
              <PasswordDisclosure username={lastUsername} open={error === "invalid"} />
            </>
          ) : (
            <div className="mt-[24px] w-full max-w-[460px] shrink-0 rounded-[16px] border border-brand-line bg-white p-[20px] shadow-[0_1px_2px_rgb(15_29_43/0.04)] sm:p-[24px] h-680:mt-[12px] h-680:p-[16px]">
              <PasswordForm username={lastUsername} />
            </div>
          )}

          {mobileAside && <div className="mt-[24px] lg:hidden">{mobileAside}</div>}
        </div>

        <SecurityFooter demoMode={demoMode} />
      </div>
    </section>
  );
}

/**
 * "Sign in with a username and password": a native disclosure, so it works
 * without JavaScript. Opens by itself after a refused password.
 */
export function PasswordDisclosure({ username, open }: { username?: string; open: boolean }) {
  return (
    <details
      className="group/pw mt-[16px] shrink-0 h-860:mt-[12px] h-680:mt-[8px] h-600:mt-[6px]"
      open={open}
    >
      <summary
        className={
          "login-focus inline-flex h-[44px] w-full cursor-pointer list-none items-center justify-center gap-[10px] rounded-[12px] border border-brand-line bg-white px-[14px] text-[14px] font-medium text-brand-accent " +
          "hover:border-brand-accent-border hover:bg-brand-accent-soft group-open/pw:border-brand-accent-border group-open/pw:bg-brand-accent-soft [&::-webkit-details-marker]:hidden " +
          "sm:w-auto sm:justify-start lg:h-[40px] lg:text-[13px] h-680:h-[34px] h-600:h-[32px]"
        }
      >
        <KeyRound size={15} strokeWidth={2} aria-hidden className="shrink-0" />
        Sign in with a username and password
        <ChevronDown
          size={15}
          strokeWidth={2}
          aria-hidden
          className="shrink-0 text-brand-ink-3 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out group-open/pw:rotate-180 group-open/pw:text-brand-accent"
        />
      </summary>
      <div className="mt-[10px] rounded-[14px] border border-brand-line bg-brand-canvas/60 p-[14px] h-680:mt-[6px] h-680:p-[10px] h-600:p-[8px]">
        <PasswordForm username={username} compact />
      </div>
    </details>
  );
}

/** Username and password. Plain HTML form posting to the signIn action. */
export function PasswordForm({ username, compact = false }: { username?: string; compact?: boolean }) {
  const input =
    "login-focus h-[44px] w-full rounded-[10px] border border-brand-line bg-white px-[14px] text-[15px] text-brand-ink shadow-[0_1px_2px_rgb(15_29_43/0.04)] placeholder:text-brand-ink-3 hover:border-[#cbd5e1] focus:border-brand-accent focus:outline-none lg:text-[14px] h-860:h-[40px] h-680:h-[36px]";
  const label = "mb-[6px] block text-[13px] font-medium text-brand-ink-2 h-680:mb-[4px] h-680:text-[12px]";
  return (
    <form
      action={signIn}
      className={compact ? "grid gap-[10px] sm:grid-cols-[1fr_1fr_auto] sm:items-end h-680:gap-[8px]" : "grid gap-[16px]"}
    >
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
        className="login-focus inline-flex h-[44px] w-full items-center justify-center gap-[8px] rounded-[10px] bg-brand-accent px-[20px] text-[14px] font-semibold text-white shadow-[0_1px_2px_rgb(15_29_43/0.08)] hover:bg-accent-hover sm:w-auto h-860:h-[40px] h-680:h-[36px]"
      >
        <LogIn size={16} strokeWidth={2} aria-hidden />
        Sign In
      </SubmitButton>
    </form>
  );
}

/** The quiet line under the panel: the security note and the sign-in mode. */
export function SecurityFooter({ demoMode }: { demoMode: boolean }) {
  return (
    <footer className="mt-[24px] flex shrink-0 flex-col gap-[8px] border-t border-brand-line pt-[16px] sm:flex-row sm:items-center sm:justify-between h-860:mt-[16px] h-860:pt-[12px] h-680:hidden lg:[main:has(details[open])_&]:hidden">
      <p className="flex items-center gap-[10px] text-[13px] text-brand-ink-2">
        <span
          aria-hidden
          className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full bg-brand-accent-soft text-brand-accent ring-1 ring-inset ring-brand-accent-border"
        >
          <Lock size={12} strokeWidth={2.25} />
        </span>
        Secure access to your healthcare workspace
      </p>
      <p className="flex items-center gap-[8px] text-[12px] text-brand-ink-2">
        {demoMode && <span aria-hidden className="h-[6px] w-[6px] shrink-0 rounded-full bg-[#20c6b7]" />}
        {demoMode ? "Demo environment • One-click sign-in is on" : "Sessions end after 12 hours"}
      </p>
    </footer>
  );
}
