import { Bot, FileText, FlaskConical, Mic, Pill } from "lucide-react";
import { PageHeader } from "@/components/ui/panel";
import { TabNav } from "@/components/ui/tab-nav";
import { requirePageAccess } from "@/lib/auth";
import { AiDemo } from "./_components/ai-demo";
import { AI_TABS, type AiTab } from "./_components/ai-tabs";

export const dynamic = "force-dynamic";

const TAB_META: Record<AiTab, { label: string; icon: typeof Bot }> = {
  copilot: { label: "Clinical Copilot", icon: Bot },
  summary: { label: "Patient Summary", icon: FileText },
  voice: { label: "Voice to EMR", icon: Mic },
  investigations: { label: "Investigation Summary", icon: FlaskConical },
  prescription: { label: "Prescription Assistant", icon: Pill },
};

/**
 * AI Assist (demonstration, 30 Nov 2026): a frontend-only preview of five AI
 * features in the doctor's EMR. Every patient, answer and transcript here is
 * sample data held in the page; nothing calls an AI service, reads a record or
 * writes to the database. Opens for whoever may open /doctor (the doctor and
 * the administrator), through requirePageAccess like every other screen.
 */
export default async function AiAssistPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requirePageAccess();
  const { tab: raw } = await searchParams;
  const tab: AiTab = (AI_TABS as readonly string[]).includes(raw ?? "") ? (raw as AiTab) : "copilot";
  return (
    <div>
      <PageHeader
        title="AI Assist"
        subtitle="Preview of AI features in the EMR. Sample patient and simulated responses only; nothing is sent or saved."
      />
      <TabNav
        label="AI Assist features"
        wrap
        items={AI_TABS.map((t) => ({ href: `/doctor/ai-assist?tab=${t}`, label: TAB_META[t].label, icon: TAB_META[t].icon, current: t === tab }))}
      />
      <div className="mt-[24px]">
        <AiDemo tab={tab} />
      </div>
    </div>
  );
}
