import { CalendarClock, ClipboardCheck, Wrench } from "lucide-react";
import { TabNav } from "@/components/ui/tab-nav";

/**
 * The views of Maintenance (owner decisions, 29 Nov 2026): the tickets with
 * the due plans and reminders, the preventive and calibration plans, and the
 * replacement checks on department requests (built with Department Requests).
 */
export function MaintenanceTabs({ current, open }: { current: "tickets" | "plans"; open?: number }) {
  return (
    <TabNav
      label="Maintenance views"
      pendingIndicator
      items={[
        { href: "/maintenance", label: "Tickets", icon: Wrench, current: current === "tickets", count: open && open > 0 ? open : null },
        { href: "/maintenance/plans", label: "Plans", icon: CalendarClock, current: current === "plans" },
        { href: "/maintenance/replacement-checks", label: "Replacement checks", icon: ClipboardCheck },
      ]}
    />
  );
}
