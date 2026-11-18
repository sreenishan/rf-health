import { ArrowLeftRight, Warehouse } from "lucide-react";
import { TabNav } from "@/components/ui/tab-nav";

/** The two views of Assets (hospital feedback step 5b): the asset register and the transfers, with the open count. */
export function AssetsTabs({ current, openTransfers }: { current: "assets" | "transfers"; openTransfers: number }) {
  return (
    <TabNav
      label="Assets views"
      pendingIndicator
      items={[
        { href: "/assets", label: "Assets", icon: Warehouse, current: current === "assets" },
        {
          href: "/assets/transfers",
          label: "Transfers",
          icon: ArrowLeftRight,
          current: current === "transfers",
          count: openTransfers > 0 ? openTransfers : null,
        },
      ]}
    />
  );
}
