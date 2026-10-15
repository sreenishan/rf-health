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

/**
 * Your own account: who you are signed in as, and changing your password.
 * After a password sign-in with a password someone else chose (seeded, or set
 * by an administrator), this is the only screen that opens until the user
 * chooses their own (HMIS-018, 150).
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
            className="flex gap-[12px] rounded-[12px] border border-warn-border bg-warn-soft px-[16px] py-[14px] text-[13.5px] leading-[20px] text-ink"
          >
            <ShieldAlert size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0 text-warn" />
            <div>
              <p className="font-semibold">Choose your own password to continue</p>
              <p className="mt-[2px] text-ink-2">
                Your password was set for you, by an administrator or when the system was set up. Change it below
                before opening any other screen. Use the password you just signed in with as the current password.
              </p>
            </div>
          </div>
        )}

        <Panel title="Signed In As" bodyClassName="px-[20px] py-[16px]">
          <div className="flex flex-wrap gap-x-[40px] gap-y-[12px]">
            <Stat label="Name" value={user.name} />
            <Stat label="Username" value={user.username ?? "Not set"} />
            <Stat label="Role" value={ROLE_LABEL[user.role] ?? user.role} />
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
