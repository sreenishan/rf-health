import Link from "next/link";
import { cn } from "@/lib/utils";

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

export function MastersNav({ active }: { active: string }) {
  return (
    <nav aria-label="Masters sections" className="-mx-[4px] mb-[20px] overflow-x-auto px-[4px] lg:hidden">
      <ul className="flex min-w-max gap-[4px] border-b border-line">
        {TABS.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={active === t.href ? "page" : undefined}
              className={cn(
                "-mb-px flex h-[40px] items-center border-b-2 px-[12px] text-[13px] font-medium whitespace-nowrap",
                active === t.href
                  ? "border-accent text-accent"
                  : "border-transparent text-ink-2 hover:text-ink"
              )}
            >
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
