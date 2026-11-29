import { TabNav } from "@/components/ui/tab-nav";
import { CurrentTabInView } from "@/components/current-tab-in-view";

/**
 * Masters is the settings area: more than a handful of screens behind a single
 * sidebar entry. On desktop its sections sit in a left-hand settings rail
 * (layout.tsx); below 1024px, and where the page column is too narrow for the
 * rail beside the list (the 1024 window with the labelled app rail kept open),
 * the same sections show as tabs above the section.
 */
export const TABS = [
  { href: "/masters", label: "Hospital Profile", icon: "Building2" },
  { href: "/masters/services", label: "Services & Tariffs", icon: "ReceiptText" },
  { href: "/masters/wards", label: "Wards", icon: "Hotel" },
  { href: "/masters/beds", label: "Beds", icon: "BedDouble" },
  { href: "/masters/specialties", label: "Specialties", icon: "Layers" },
  { href: "/masters/consultants", label: "Consultants", icon: "Stethoscope" },
  // Where staff work (hospital feedback step 5a): Staff and Module Access read it.
  { href: "/masters/departments", label: "Departments", icon: "Network" },
  // Leave types and their annual entitlements (hospital feedback step 5d): My Leave and Staff Leave read them.
  { href: "/masters/leave-types", label: "Leave Types", icon: "CalendarOff" },
  { href: "/masters/drugs", label: "Drug Formulary", icon: "Pill" },
  { href: "/masters/payers", label: "Payers", icon: "Landmark" },
  { href: "/masters/icd", label: "ICD-10 Codes", icon: "FileCode2" },
  { href: "/masters/users", label: "Users & Roles", icon: "Users" },
  { href: "/masters/security", label: "Security", icon: "ShieldCheck" },
  // AI assistants lane: the provider's status (read only) and the online-AI patient data consent.
  { href: "/masters/ai", label: "AI Assistants", icon: "Sparkles" },
] as const;

/**
 * The sections below 1024px (and in a column under 878px, 906px from 1280px): the shared underline tabs (ui/tab-nav.tsx),
 * compact and without icons. They wrap onto further rows (`wrap`, as the
 * patient record's tabs do below 1280) rather than hide sections behind a
 * sideways scroll, so every section is in view and reachable on a tablet and a
 * phone. On a phone the thirteen sections take several rows, so they sit in one
 * bordered tray as segments (`trayOnPhone`, the current one raised) and read
 * as one set rather than unruled rows of links. The pressed tab shows a
 * spinner while its section loads. The current section is kept in view by the
 * same helper as the patient record's tabs (UI-09): only the strip would move,
 * never the page, so a jump to #edit-form is kept.
 */
export function MastersNav({ active }: { active: string }) {
  return (
    <TabNav
      label="Masters sections"
      density="compact"
      wrap
      trayOnPhone
      pendingIndicator
      className="lg:max-xl:@min-[878px]/masters:hidden xl:@min-[906px]/masters:hidden"
      items={TABS.map((t) => ({ href: t.href, label: t.label, current: active === t.href }))}
    >
      <CurrentTabInView current={active} />
    </TabNav>
  );
}
