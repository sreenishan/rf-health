import { CalendarRange, Scale } from "lucide-react";
import { TabNav } from "@/components/ui/tab-nav";

/** The two views of Staff Leave (hospital feedback step 5d): every request, with the pending count, and the balances. */
export function StaffLeaveTabs({ current, pending }: { current: "requests" | "balances"; pending: number }) {
  return (
    <TabNav
      label="Staff Leave views"
      pendingIndicator
      items={[
        {
          href: "/staff-leave",
          label: "Requests",
          icon: CalendarRange,
          current: current === "requests",
          count: pending > 0 ? pending : null,
        },
        { href: "/staff-leave/balances", label: "Balances", icon: Scale, current: current === "balances" },
      ]}
    />
  );
}
