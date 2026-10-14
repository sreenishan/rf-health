import { redirect } from "next/navigation";
import { KeyRound } from "lucide-react";
import { changePassword } from "@/app/actions/session";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/constants";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { PageHeader, Panel, Stat } from "@/components/ui/panel";

export const dynamic = "force-dynamic";

/** Your own account: who you are signed in as, and changing your password. */
export default async function AccountPage() {
  await requirePageAccess();
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  return (
    <>
      <PageHeader title="My Account" subtitle="Your sign-in details" />
      <div className="grid max-w-[880px] gap-[20px]">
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
              <Field label="New password" required span={6} hint="At least 8 characters, with letters and numbers.">
                <Input name="next" type="password" required minLength={8} autoComplete="new-password" />
              </Field>
              <Field label="Confirm new password" required span={6}>
                <Input name="confirm" type="password" required minLength={8} autoComplete="new-password" />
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
