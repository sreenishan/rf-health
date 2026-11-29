import { desc, eq, gte, sql } from "drizzle-orm";
import { saveAiSettings } from "@/app/actions/ai";
import { aiSetting, aiSuggestion, appUser, db, first } from "@/lib/db";
import { requirePageAccess } from "@/lib/auth";
import { isPublicDemo } from "@/lib/deployment";
import { ACTION_ROLES } from "@/lib/action-roles";
import { ROLE_LABEL } from "@/lib/role-labels";
import { fmtDateTime } from "@/lib/utils";
import { aiEnvOf, aiStatusLines } from "@/lib/ai/config";
import { AI_FEATURES, AI_FEATURE_KEYS } from "@/lib/ai/features";
import { currentAiConfig } from "@/lib/ai/server";
import { LockedFieldset, PublicDemoLockNotice } from "@/components/public-demo-lock";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { StatusPill } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { SubmitButton } from "@/components/ui/submit-button";
import { MastersNav } from "../_lib/nav";
import { MastersHeader } from "../_lib/section";

export const dynamic = "force-dynamic";

/**
 * AI Assistants (AI assistants lane): the provider configuration as the
 * server reads it (read only: which environment variables are set, never a
 * key's value), whether the assistants are on and why not, who may use each
 * assistant (from ACTION_ROLES), the last 30 days' requests, and the one
 * setting: the administrator's consent that de-identified patient data may
 * be sent to the online model. Turning it on asks for an explicit
 * confirmation; turning it off never does. The administrator's own
 * (Masters); locked on the public demo.
 */
export default async function AiSettingsPage() {
  await requirePageAccess();
  const env = aiEnvOf(process.env);
  const lines = aiStatusLines(env);
  const config = await currentAiConfig();
  const locked = isPublicDemo();

  // The setting and its last change, and the last 30 days' use; none of it before the AI tables exist.
  let ready = true;
  let setting: { allow: boolean; by: string | null; at: Date | null } = { allow: false, by: null, at: null };
  let usage: { feature: string; total: number; failed: number; accepted: number; rejected: number }[] = [];
  try {
    const row = await db
      .select({ allow: aiSetting.allowOnlinePatientData, by: appUser.name, at: aiSetting.updatedAt })
      .from(aiSetting)
      .leftJoin(appUser, eq(appUser.id, aiSetting.updatedBy))
      .where(eq(aiSetting.id, 1))
      .then(first);
    if (row) setting = { allow: row.allow, by: row.by, at: row.at };
    usage = await db
      .select({
        feature: aiSuggestion.feature,
        total: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) filter (where ${aiSuggestion.status} = 'failed')::int`,
        accepted: sql<number>`count(*) filter (where ${aiSuggestion.outcome} = 'accepted')::int`,
        rejected: sql<number>`count(*) filter (where ${aiSuggestion.outcome} = 'rejected')::int`,
      })
      .from(aiSuggestion)
      .where(gte(aiSuggestion.requestedAt, new Date(Date.now() - 30 * 86_400_000)))
      .groupBy(aiSuggestion.feature)
      .orderBy(desc(sql`count(*)`));
  } catch {
    ready = false;
  }

  const rule = (label: string, value: React.ReactNode) => (
    <li key={label} className="flex flex-col gap-[2px] py-[10px] sm:flex-row sm:items-baseline sm:justify-between sm:gap-[16px]">
      <span className="shrink-0 font-mono text-label text-ink-3">{label}</span>
      <span className="font-medium text-ink sm:text-right">{value}</span>
    </li>
  );

  return (
    <>
      <MastersHeader section="/masters/ai" subtitle="The AI provider, who may use each assistant, and whether patient data may leave the hospital" />
      <MastersNav active="/masters/ai" />

      <div className="grid max-w-[880px] gap-[20px]">
        <Panel title="Status">
          <p className="flex flex-wrap items-center gap-[8px] text-body-sm text-ink-2">
            <StatusPill tone={config.enabled ? "ok" : "neutral"}>{config.enabled ? "On" : "Off"}</StatusPill>
            {config.enabled
              ? config.online
                ? `Online model ${config.model}: requests are de-identified, then sent outside the hospital.`
                : `Local model ${config.model} on a hospital machine: nothing leaves the hospital.`
              : config.reason}
          </p>
          {!ready && (
            <p className="mt-[10px] text-caption font-medium text-warn">
              The AI tables are not set up yet (the AI migration has not been applied): every assistant stays off and the setting below cannot be saved.
            </p>
          )}
          <p className="mt-[10px] text-caption text-ink-3">
            Every answer is a draft a clinician reviews; nothing is saved into a record unless they put it in a form and save it. Every request is
            logged without the patient&rsquo;s identifiers. See docs/AI.md for running a local model.
          </p>
        </Panel>

        <Panel title="Provider Configuration" note="read only: set in the server's environment" bodyClassName="px-gutter py-[8px]">
          <ul className="divide-y divide-line text-body-sm" data-ai-config>
            {lines.map((l) => rule(l.label, l.value))}
          </ul>
          <p className="border-t border-line pb-[6px] pt-[10px] text-caption text-ink-3">
            Keys are never shown here. A change to these needs the server restarted (or redeployed).
          </p>
        </Panel>

        <Panel title="Patient Data and the Online Model">
          {locked && <PublicDemoLockNotice className="mb-[16px]" />}
          <form action={saveAiSettings}>
            <NoImplicitSubmit />
            <LockedFieldset locked={locked || !ready}>
              <label className="flex cursor-pointer items-start gap-[10px]">
                <input
                  type="checkbox"
                  name="allowOnline"
                  defaultChecked={setting.allow}
                  className="mt-[3px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
                />
                <span className="text-body-sm text-ink">
                  <span className="font-semibold">Allow de-identified patient data to be sent to the online model</span>
                  <span className="mt-[2px] block text-ink-3">
                    Only age, sex and clinical content are sent; the name, phone, Aadhaar, address and UHID are removed first, and a request is
                    refused if any is still found. Needed only for the online provider (anthropic); the local model never sends anything out.
                  </span>
                </span>
              </label>
              <label className="mt-[12px] flex cursor-pointer items-start gap-[10px] rounded-control border border-warn-border bg-warn-soft p-[12px]">
                <input type="checkbox" name="confirm" className="mt-[3px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]" />
                <span className="text-body-sm text-ink-2">
                  I confirm the hospital has approved sending de-identified patient data to the online AI provider (needed to turn it on).
                </span>
              </label>
              <div className="mt-[16px] flex flex-wrap items-center justify-between gap-[12px] border-t border-line pt-[16px]">
                <p className="flex flex-wrap items-center gap-[8px] text-label text-ink-3">
                  Currently:{" "}
                  <StatusPill tone={setting.allow ? "warn" : "ok"}>{setting.allow ? "Allowed (de-identified)" : "Not allowed"}</StatusPill>
                  {setting.at && (
                    <span>
                      {" "}
                      · {setting.by ?? "–"}, {fmtDateTime(setting.at)}
                    </span>
                  )}
                </p>
                <SubmitButton>Save Setting</SubmitButton>
              </div>
            </LockedFieldset>
          </form>
        </Panel>

        <Panel title="Assistants and Who May Use Them" bodyClassName="px-gutter py-[8px]">
          <ul className="divide-y divide-line text-body-sm">
            {AI_FEATURE_KEYS.map((k) => {
              const used = usage.find((u) => u.feature === k);
              return (
                <li key={k} className="flex flex-col gap-[2px] py-[10px] sm:flex-row sm:items-baseline sm:justify-between sm:gap-[16px]">
                  <span className="font-medium text-ink">{AI_FEATURES[k].label}</span>
                  <span className="text-ink-3 sm:text-right">
                    {(ACTION_ROLES[AI_FEATURES[k].action] as readonly string[]).map((r) => ROLE_LABEL[r] ?? r).join(", ")}
                    {used ? ` · ${used.total} in 30 days (${used.accepted} used, ${used.rejected} discarded, ${used.failed} failed)` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-line pb-[6px] pt-[10px] text-caption text-ink-3">
            The administrator cannot use the assistants: drafting clinical content is clinical work. &ldquo;Ask the records&rdquo; (questions over a
            patient&rsquo;s record) is designed but not built: see docs/AI.md.
          </p>
        </Panel>
      </div>
    </>
  );
}
