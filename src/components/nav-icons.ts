import {
  BedDouble,
  Boxes,
  Building2,
  CalendarDays,
  ChartColumn,
  Circle,
  ClipboardList,
  FileCheck,
  FileCode2,
  FileSearch,
  FileSpreadsheet,
  Files,
  FlaskConical,
  History,
  Hotel,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  PackageCheck,
  Pill,
  Receipt,
  ReceiptText,
  ScanLine,
  Settings,
  ShieldCheck,
  Siren,
  Stethoscope,
  TestTube,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * Icons referenced by name in navigation data (NAV_BY_ROLE, the Masters tabs).
 * An explicit map rather than `import * as Icons`, which pulls the entire
 * icon set into every route that renders the shell.
 */
const NAV_ICONS: Record<string, LucideIcon> = {
  BedDouble,
  Boxes,
  Building2,
  CalendarDays,
  ChartColumn,
  ClipboardList,
  FileCheck,
  FileCode2,
  FileSearch,
  FileSpreadsheet,
  Files,
  FlaskConical,
  History,
  Hotel,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  PackageCheck,
  Pill,
  Receipt,
  ReceiptText,
  ScanLine,
  Settings,
  ShieldCheck,
  Siren,
  Stethoscope,
  TestTube,
  UserPlus,
  Users,
};

export function navIcon(name: string): LucideIcon {
  return NAV_ICONS[name] ?? Circle;
}
