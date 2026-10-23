import { redirect } from "next/navigation";
import { KeyRound, ShieldAlert } from "lucide-react";
import { changePassword } from "@/app/actions/session";
import { getSignedIn, requirePageAccess } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/constants";
import { PASSWORD_MIN_LENGTH, PASSWORD_RULE } from "@/lib/passwords";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { PageHeader, Panel, Stat } from "@/components/ui/panel";

export const dynamic = "force-dynamic";

/** Two letters for the monogram: the first and last word of the name, an honorific ("Dr.") skipped. */
function initialsOf(name: string): string {
  const words = name
    .replace(/^(Dr|Sr|Mr|Mrs|Ms)\.\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const first = words[0]?.charAt(0) ?? "";
  const last = words.length > 1 ? words[words.length - 1].charAt(0) : "";
  return (first + last).toUpperCase();
}

/**
 * Your own account: who you are signed in as, and changing your password.
 * After a password sign-in with a password someone else chose (seeded, or set
 * by an administrator), this is the only screen that opens until the user
 * chooses their own (HMIS-018, 150).
 *
 * Presentation: one column of panels (a settings page reads top to bottom);
 * the identity panel carries the same navy monogram as the patient banner.
 * The form, its fields, their names and its one submit button are unchanged.
 */
export default async function AccountPage() {
  await requirePageAccess();
  const signedIn = await getSignedIn();
  if (!signedIn) redirect("/login");
  const { user, passwordChangeRequired } = signedIn;

  return (
    <>
      <PageHeader title="My Account" subtitle="Your sign-in details" />
      <div className="grid max-w-[880px] gap-[20px]">
        {passwordChangeRequired && (
          <div
            role="alert"
            data-password-change-required
            className="flex gap-[12px] rounded-card border border-warn-border bg-warn-soft px-gutter-sm py-[14px] text-body text-ink shadow-card sm:px-gutter"
          >
            <span
              aria-hidden
              className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control border border-warn-border bg-surface text-warn"
            >
              <ShieldAlert size={16} strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <p className="font-semibold">Choose your own password to continue</p>
              <p className="mt-[2px] text-ink-2">
                Your password was set for you, by an administrator or when the system was set up. Change it below
                before opening any other screen. Use the password you just signed in with as the current password.
              </p>
            </div>
          </div>
        )}

        <Panel title="Signed In As" bodyClassName="px-gutter py-[18px]">
          <div className="flex flex-wrap items-center gap-x-[20px] gap-y-[14px]">
            <span
              aria-hidden
              className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-full bg-rail text-[15px] font-semibold tracking-[0.02em] text-white"
            >
              {initialsOf(user.name)}
            </span>
            <div className="grid min-w-0 flex-1 basis-[240px] grid-cols-1 gap-x-[32px] gap-y-[12px] sm:grid-cols-3">
              <Stat label="Name" value={user.name} />
              <Stat label="Username" value={user.username ?? "Not set"} />
              <Stat label="Role" value={ROLE_LABEL[user.role] ?? user.role} />
            </div>
          </div>
        </Panel>

        <Panel title="Change Password">
          <form action={changePassword}>
            <FieldGrid>
              <Field label="Current password" required span={12}>
                <Input name="current" type="password" required autoComplete="current-password" />
              </Field>
              <Field label="New password" required span={6} hint={PASSWORD_RULE}>
                <Input name="next" type="password" required minLength={PASSWORD_MIN_LENGTH} autoComplete="new-password" />
              </Field>
              <Field label="Confirm new password" required span={6}>
                <Input name="confirm" type="password" required minLength={PASSWORD_MIN_LENGTH} autoComplete="new-password" />
              </Field>
            </FieldGrid>
            <div className="mt-[20px] flex justify-end border-t border-line pt-[16px]">
              <SubmitButton>
                <KeyRound size={15} strokeWidth={2} />
                Change Password
              </SubmitButton>
            </div>
          </form>
        </Panel>
      </div>
    </>
  );
}
