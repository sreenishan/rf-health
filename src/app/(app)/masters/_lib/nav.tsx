import { TabNav } from "@/components/ui/tab-nav";
import { CurrentTabInView } from "./current-tab";

/**
 * Masters is the settings area: more than a handful of screens behind a single
 * sidebar entry. On desktop its sections sit in a left-hand settings rail
 * (layout.tsx); below 1024px the same sections show as a scrolling tab strip.
 */
export const TABS = [
  { href: "/masters", label: "Hospital Profile", icon: "Building2" },
  { href: "/masters/services", label: "Services & Tariffs", icon: "ReceiptText" },
  { href: "/masters/wards", label: "Wards", icon: "Hotel" },
  { href: "/masters/beds", label: "Beds", icon: "BedDouble" },
  { href: "/masters/specialties", label: "Specialties", icon: "Layers" },
  { href: "/masters/consultants", label: "Consultants", icon: "Stethoscope" },
  { href: "/masters/drugs", label: "Drug Formulary", icon: "Pill" },
  { href: "/masters/payers", label: "Payers", icon: "Landmark" },
  { href: "/masters/icd", label: "ICD-10 Codes", icon: "FileCode2" },
  { href: "/masters/users", label: "Users & Roles", icon: "Users" },
  { href: "/masters/security", label: "Security", icon: "ShieldCheck" },
] as const;

/**
 * The sections below 1024px: the shared underline tabs (ui/tab-nav.tsx), one
 * row that scrolls sideways, opened on the current section. Compact: eleven
 * tabs, so the strip shows as many as it can and no icons. The pressed tab
 * shows a spinner while its section loads.
 */
export function MastersNav({ active }: { active: string }) {
  return (
    <TabNav
      label="Masters sections"
      density="compact"
      pendingIndicator
      className="lg:hidden"
      items={TABS.map((t) => ({ href: t.href, label: t.label, current: active === t.href }))}
    >
      <CurrentTabInView />
    </TabNav>
  );
}
