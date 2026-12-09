import { UtensilsCrossed } from "lucide-react";
import { requirePageAccess } from "@/lib/auth";
import { kitchenDietList } from "@/lib/dietary-data";
import { DIET_TYPE_LABEL, type DietType } from "@/lib/db/dietary-schema";
import { fmtDateTime } from "@/lib/utils";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";

export const dynamic = "force-dynamic";

function dietBadge(dietType: DietType) {
  if (dietType === "npo") return <Badge tone="critical">NPO</Badge>;
  if (dietType === "clear_liquid" || dietType === "liquid")
    return <Badge tone="warn">{DIET_TYPE_LABEL[dietType]}</Badge>;
  return <Badge tone="neutral">{DIET_TYPE_LABEL[dietType]}</Badge>;
}

export default async function DietaryPage() {
  await requirePageAccess();
  const rows = await kitchenDietList();

  // Group by ward
  const byWard = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = r.wardName;
    if (!byWard.has(key)) byWard.set(key, []);
    byWard.get(key)!.push(r);
  }

  const npoCount = rows.filter((r) => r.diet?.dietType === "npo").length;
  const unorderedCount = rows.filter((r) => !r.diet).length;

  return (
    <>
      <PageHeader
        title="Dietary — Current Diet Orders"
        subtitle={`${rows.length} inpatients · ${npoCount} NPO · ${unorderedCount} no diet ordered`}
      />

      {rows.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<UtensilsCrossed size={32} />}
            title="No inpatients"
            message="No patients are currently admitted."
          />
        </Panel>
      ) : (
        Array.from(byWard.entries()).map(([wardName, wardRows]) => (
          <Panel key={wardName} title={wardName} bodyClassName="p-0">
            <Table>
              <THead>
                <TR>
                  <TH>Bed</TH>
                  <TH>Patient</TH>
                  <TH>Diet</TH>
                  <TH>Notes</TH>
                  <TH>Ordered</TH>
                </TR>
              </THead>
              <TBody>
                {wardRows.map((r) => (
                  <TR key={r.admissionId} className={r.diet?.dietType === "npo" ? "bg-destructive/5" : undefined}>
                    <TD className="font-medium tnum text-ink">{r.bedNumber}</TD>
                    <TD>
                      <span className="font-medium text-ink">{r.patientName}</span>
                      <span className="ml-[6px] text-caption text-ink-3 tnum">{r.uhid}</span>
                    </TD>
                    <TD>
                      {r.diet ? (
                        dietBadge(r.diet.dietType as DietType)
                      ) : (
                        <span className="text-caption text-ink-3 italic">No diet ordered</span>
                      )}
                    </TD>
                    <TD className="text-ink-2 max-w-[200px] truncate">{r.diet?.notes ?? "—"}</TD>
                    <TD className="tnum text-ink-2 text-caption">
                      {r.diet ? (
                        <>
                          {fmtDateTime(r.diet.orderedAt)}
                          {r.diet.orderedByName && (
                            <span className="block text-ink-3">{r.diet.orderedByName}</span>
                          )}
                        </>
                      ) : (
                        "—"
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Panel>
        ))
      )}
    </>
  );
}
