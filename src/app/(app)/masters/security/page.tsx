import { ShieldCheck } from "lucide-react";
import { saveSecurity } from "@/app/actions/masters";
import { isDemoMode, requirePageAccess } from "@/lib/auth";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { SubmitButton } from "@/components/ui/submit-button";
import { PageHeader, Panel } from "@/components/ui/panel";
import { MastersNav } from "../_lib/nav";

export const dynamic = "force-dynamic";

/** Sign-in settings: demo mode, and the rules every sign-in follows. */
export default async function SecurityPage() {
  await requirePageAccess();
  await ensureSeeded();
  const demoMode = await isDemoMode();

  const option = (value: "on" | "off", title: string, body: string) => (
    <label className="flex cursor-pointer gap-[12px] rounded-[10px] border border-line bg-white p-[16px] has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
      <input type="radio" name="demoMode" value={value} defaultChecked={demoMode === (value === "on")} className="mt-[3px] accent-[var(--color-accent)]" />
      <span>
        <span className="block text-[14px] font-semibold text-ink">{title}</span>
        <span className="mt-[4px] block text-[13px] leading-[19px] text-ink-3">{body}</span>
      </span>
    </label>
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
                "Everyone signs in with a username and password. One-click sign-in and the role switcher are switched off."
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

        <Panel title="Rules in Force" bodyClassName="px-[20px] py-[12px]">
          <ul className="divide-y divide-line text-[13px]">
            <li className="flex justify-between gap-[16px] py-[10px]"><span className="text-ink-3">Session length</span><span className="font-medium text-ink">12 hours, then sign in again</span></li>
            <li className="flex justify-between gap-[16px] py-[10px]"><span className="text-ink-3">Password rule</span><span className="font-medium text-ink">8+ characters, letters and numbers</span></li>
            <li className="flex justify-between gap-[16px] py-[10px]"><span className="text-ink-3">Password storage</span><span className="font-medium text-ink">Salted scrypt hash, never shown</span></li>
            <li className="flex justify-between gap-[16px] py-[10px]"><span className="text-ink-3">Screen access</span><span className="font-medium text-ink">Each role opens its own menu; Administrator opens all</span></li>
          </ul>
        </Panel>
      </div>
    </>
  );
}
