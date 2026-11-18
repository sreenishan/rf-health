import { FileSpreadsheet, IdCard } from "lucide-react";
import { TabNav } from "@/components/ui/tab-nav";

/** The two views of Payroll (hospital feedback step 5f): the monthly salary register and the staff's salary structures. */
export function PayrollTabs({ current, drafts = 0 }: { current: "register" | "structures"; drafts?: number }) {
  return (
    <TabNav
      label="Payroll views"
      pendingIndicator
      items={[
        { href: "/payroll", label: "Salary Register", icon: FileSpreadsheet, current: current === "register", count: drafts > 0 ? drafts : null },
        { href: "/payroll/structures", label: "Salary Structures", icon: IdCard, current: current === "structures" },
      ]}
    />
  );
}
