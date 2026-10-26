import { TabNav } from "@/components/ui/tab-nav";
import { CurrentTabInView } from "@/components/current-tab-in-view";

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
 * The sections below 1024px: the shared underline tabs (ui/tab-nav.tsx),
 * compact and without icons. On a tablet they wrap onto a further row (as the
 * patient record's tabs do below 1280), so every section is in view. On a
 * phone eleven tabs would wrap into five loose rows of links, so there they
 * are one row that scrolls sideways (`wrap="from-sm"`), its edges shaded where
 * sections lie beyond, opened on the current section. The pressed tab shows a
 * spinner while its section loads. The current section is kept in view by the
 * same helper as the patient record's tabs (UI-09): only the strip moves, never
 * the page, so a jump to #edit-form is kept.
 */
export function MastersNav({ active }: { active: string }) {
  return (
    <TabNav
      label="Masters sections"
      density="compact"
      wrap="from-sm"
      pendingIndicator
      className="lg:hidden"
      items={TABS.map((t) => ({ href: t.href, label: t.label, current: active === t.href }))}
    >
      <CurrentTabInView current={active} />
    </TabNav>
  );
}
