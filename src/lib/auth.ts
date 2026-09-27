import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db, appUser, type AppUser } from "@/lib/db";

/**
 * Cosmetic authentication (§3). The cookie holds a user id and nothing else —
 * there is no password check, no session, and no permission enforcement
 * anywhere in this application. Role changes only which links the sidebar
 * renders. Do not build authorisation on top of this.
 */

export const AUTH_COOKIE = "hms_uid";

export async function getCurrentUser(): Promise<AppUser | null> {
  const jar = await cookies();
  const raw = jar.get(AUTH_COOKIE)?.value;
  if (!raw) return null;
  const id = Number(raw);
  if (!Number.isFinite(id)) return null;
  const [u] = await db.select().from(appUser).where(eq(appUser.id, id)).limit(1);
  return u ?? null;
}

/** Nav items per role. The only thing `role` actually controls (§3). */
export const NAV_BY_ROLE: Record<string, { href: string; label: string; icon: string }[]> = {
  front_desk: [
    { href: "/patients", label: "Patients", icon: "Users" },
    { href: "/patients/new", label: "Register Patient", icon: "UserPlus" },
    { href: "/appointments", label: "Appointments", icon: "CalendarDays" },
    { href: "/emergency", label: "Casualty", icon: "Siren" },
    { href: "/opd", label: "OPD Queue", icon: "ClipboardList" },
    { href: "/admissions", label: "Admission Requests", icon: "BedDouble" },
    { href: "/beds", label: "Bed Board", icon: "LayoutGrid" },
  ],
  doctor: [
    { href: "/doctor", label: "My Queue", icon: "ClipboardList" },
    { href: "/doctor/inpatients", label: "My Inpatients", icon: "BedDouble" },
    { href: "/appointments", label: "Appointments", icon: "CalendarDays" },
    { href: "/patients", label: "Patients", icon: "Users" },
    { href: "/beds", label: "Bed Board", icon: "LayoutGrid" },
  ],
  nurse: [
    { href: "/nurse", label: "OPD Queue", icon: "ClipboardList" },
    { href: "/nurse/inpatients", label: "Ward Patients", icon: "BedDouble" },
    { href: "/emergency", label: "Casualty", icon: "Siren" },
    { href: "/pharmacy/indents", label: "Ward Indents", icon: "PackageCheck" },
    { href: "/beds", label: "Bed Board", icon: "LayoutGrid" },
  ],
  lab: [
    { href: "/lab", label: "Pending Samples", icon: "TestTube" },
    { href: "/lab/results", label: "Result Entry", icon: "FlaskConical" },
    { href: "/lab/reports", label: "Released Reports", icon: "FileCheck" },
  ],
  radiology: [
    { href: "/radiology", label: "Worklist", icon: "ScanLine" },
    { href: "/radiology/reports", label: "Reported Studies", icon: "FileCheck" },
  ],
  pharmacy: [
    { href: "/pharmacy", label: "Dispensing", icon: "Pill" },
    { href: "/pharmacy/stock", label: "Stock", icon: "Boxes" },
    { href: "/pharmacy/indents", label: "Ward Indents", icon: "PackageCheck" },
  ],
  insurance: [
    { href: "/insurance", label: "Pre-Authorisation", icon: "ShieldCheck" },
    { href: "/insurance/claims", label: "Claims", icon: "FileSpreadsheet" },
  ],
  mrd: [
    { href: "/mrd", label: "Coding Worklist", icon: "FileSearch" },
    { href: "/mrd/records", label: "Case Records", icon: "Files" },
  ],
  billing: [
    { href: "/billing", label: "Billable Encounters", icon: "Receipt" },
    { href: "/billing/history", label: "Bill History", icon: "Files" },
    { href: "/insurance/claims", label: "Claims", icon: "FileSpreadsheet" },
    { href: "/patients", label: "Patients", icon: "Users" },
  ],
  admin: [
    { href: "/dashboard", label: "Dashboard", icon: "LayoutDashboard" },
    { href: "/reports", label: "Reports & MIS", icon: "ChartColumn" },
    { href: "/patients", label: "Patients", icon: "Users" },
    { href: "/appointments", label: "Appointments", icon: "CalendarDays" },
    { href: "/opd", label: "OPD Queue", icon: "ClipboardList" },
    { href: "/beds", label: "Bed Board", icon: "LayoutGrid" },
    { href: "/lab", label: "Laboratory", icon: "TestTube" },
    { href: "/radiology", label: "Radiology", icon: "ScanLine" },
    { href: "/pharmacy", label: "Pharmacy", icon: "Pill" },
    { href: "/insurance", label: "Insurance", icon: "ShieldCheck" },
    { href: "/mrd", label: "Medical Records", icon: "FileSearch" },
    { href: "/billing", label: "Billing", icon: "Receipt" },
    { href: "/masters", label: "Masters", icon: "Settings" },
  ],
};
