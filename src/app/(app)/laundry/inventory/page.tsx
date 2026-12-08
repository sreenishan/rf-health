import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { requirePageAccess } from "@/lib/auth";
import { linenInventoryList } from "@/lib/laundry-data";

export const dynamic = "force-dynamic";

export default async function LinenInventoryPage() {
  await requirePageAccess();
  const rows = await linenInventoryList();

  return (
    <>
      <PageHeader
        title="Linen Inventory"
        subtitle="Current counts of dirty, clean and damaged linen per item type"
        breadcrumb={<Link href="/laundry">Laundry Management</Link>}
      />

      <section aria-label="Linen inventory">
        {rows.length === 0 ? (
          <EmptyState message="No inventory records yet." />
        ) : (
          <Card as="div">
            <Table>
              <THead>
                <TR>
                  <TH>Item Type</TH>
                  <TH>Dirty</TH>
                  <TH>Clean</TH>
                  <TH>Damaged</TH>
                  <TH>Last Updated</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <TR key={row.id}>
                    <TD className="font-medium">{row.itemType}</TD>
                    <TD>
                      <Badge tone={row.dirtyCount > 0 ? "warn" : "neutral"}>{row.dirtyCount}</Badge>
                    </TD>
                    <TD>
                      <Badge tone={row.cleanCount > 0 ? "ok" : "neutral"}>{row.cleanCount}</Badge>
                    </TD>
                    <TD>
                      <Badge tone={row.damagedCount > 0 ? "critical" : "neutral"}>{row.damagedCount}</Badge>
                    </TD>
                    <TD>{row.lastUpdated.toLocaleString("en-IN")}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
        )}
      </section>
    </>
  );
}
