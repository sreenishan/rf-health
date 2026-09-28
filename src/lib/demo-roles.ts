import {
  BedDouble,
  ClipboardList,
  FileSearch,
  FlaskConical,
  Pill,
  Receipt,
  ScanLine,
  ShieldCheck,
  Stethoscope,
  UserRoundCog,
  type LucideIcon,
} from "lucide-react";

/**
 * The one place the login page describes each role: card order, title, what
 * the role covers, and its icon. Who can open what is still decided by
 * NAV_BY_ROLE in @/lib/access; this is presentation only.
 *
 * One-click sign-in needs no credentials. Selecting a card posts the existing
 * `loginAs` action for that seeded user, which is refused unless demo mode is
 * on (Masters, Security).
 */
export type DemoRole = { title: string; summary: string; icon: LucideIcon };

export const DEMO_ROLES: Record<string, DemoRole> = {
  admin: { title: "Hospital Administrator", summary: "Operations, analytics, users and every screen", icon: UserRoundCog },
  doctor: { title: "Doctor", summary: "Consultations, clinical notes, orders and discharge", icon: Stethoscope },
  nurse: { title: "Nursing Staff", summary: "Vitals, nursing notes and ward observations", icon: BedDouble },
  front_desk: { title: "Front Desk", summary: "Registration, appointments, OPD queue and beds", icon: ClipboardList },
  billing: { title: "Billing", summary: "Charge posting, payer split and final bills", icon: Receipt },
  lab: { title: "Laboratory", summary: "Sample collection, result entry and reports", icon: FlaskConical },
  radiology: { title: "Radiology", summary: "Imaging worklist and reported studies", icon: ScanLine },
  pharmacy: { title: "Pharmacy", summary: "Dispensing, stock and ward indents", icon: Pill },
  insurance: { title: "Insurance Desk", summary: "Pre-authorisation and claims", icon: ShieldCheck },
  mrd: { title: "Medical Records", summary: "ICD-10 coding and case records", icon: FileSearch },
};

/** Card order on the login page: the administrator first, then clinical, then support desks. */
export const DEMO_ROLE_ORDER = Object.keys(DEMO_ROLES);
