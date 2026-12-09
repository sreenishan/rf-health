import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Label, Input, Select, Textarea } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { medicalRecordRequestList } from "@/lib/nmc-data";
import { createMedicalRecordRequest, updateMrrStatus } from "@/app/actions/nmc";
import type { MrrStatus } from "@/lib/db";

export const dynamic = "force-dynamic";

const STATUS_TONE: Record<string, "warn" | "ok" | "critical" | "neutral"> = {
  pending: "warn",
  identity_verified: "neutral",
  fulfilled: "ok",
  rejected: "critical",
};

const REQUEST_TYPES = [
  { value: "certified_copy", label: "Certified Copy" },
  { value: "summary", label: "Summary" },
  { value: "referral_letter", label: "Referral Letter" },
  { value: "insurance_report", label: "Insurance Report" },
  { value: "legal_report", label: "Legal Report" },
  { value: "other", label: "Other" },
];

export default async function NmcRecordsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const user = await requirePageAccess();
  const sp = await searchParams;
  const statusFilter = sp.status as MrrStatus | undefined;
  const rows = await medicalRecordRequestList(statusFilter);

  const canCreate = ["mrd", "admin"].includes(user.role);

  return (
    <>
      <PageHeader
        title="Medical Record Requests"
        subtitle="72-hour SLA tracking for certified copies, summaries, and reports"
        breadcrumb={<Link href="/nmc">NMC Compliance</Link>}
      />

      {canCreate && (
        <Card as="section" aria-label="New request" className="mb-[20px] p-[16px]">
          <h2 className="mb-[12px] text-body-sm font-medium text-ink">New Record Request</h2>
          <form action={createMedicalRecordRequest} className="flex flex-wrap gap-[16px]">
            <div className="min-w-[180px] flex-1">
              <Label htmlFor="patientId">Patient ID (UHID)</Label>
              <Input id="patientId" name="patientId" type="number" required placeholder="Patient ID" />
            </div>
            <div className="min-w-[180px] flex-1">
              <Label htmlFor="requestorName">Requestor Name</Label>
              <Input id="requestorName" name="requestorName" required placeholder="Requestor name" />
            </div>
            <div className="min-w-[160px] flex-none">
              <Label htmlFor="requestorRelationship">Relationship</Label>
              <Input id="requestorRelationship" name="requestorRelationship" placeholder="e.g. Self, Spouse" />
            </div>
            <div className="min-w-[160px] flex-none">
              <Label htmlFor="requestType">Type</Label>
              <Select id="requestType" name="requestType" required>
                <option value="">Select type…</option>
                {REQUEST_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </div>
            <div className="w-full">
              <Label htmlFor="purpose">Purpose</Label>
              <Textarea id="purpose" name="purpose" required rows={2} placeholder="Reason for requesting records…" />
            </div>
            <div className="flex w-full justify-end">
              <Button type="submit" variant="primary">Create Request</Button>
            </div>
          </form>
        </Card>
      )}

      <div className="mb-[12px] flex flex-wrap gap-[8px]">
        {[undefined, "pending", "identity_verified", "fulfilled", "rejected"].map((s) => (
          <Link
            key={s ?? "all"}
            href={s ? `/nmc/records?status=${s}` : "/nmc/records"}
            className={`rounded-pill border px-[12px] py-[4px] text-sm transition-colors ${statusFilter === s ? "border-accent bg-accent text-on-accent" : "border-line bg-surface text-ink hover:bg-surface-2"}`}
          >
            {s ? s.replace("_", " ") : "All"}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <EmptyState title="No record requests found." />
      ) : (
        <Card as="div">
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH>UHID</TH>
                <TH>Type</TH>
                <TH>Requestor</TH>
                <TH>Status</TH>
                <TH>Due</TH>
                <TH>Actions</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((row) => (
                <TR key={row.id} className={row.isOverdue ? "bg-critical/5" : undefined}>
                  <TD className="font-medium">{row.patientName}</TD>
                  <TD className="font-mono text-sm">{row.uhid}</TD>
                  <TD>{REQUEST_TYPES.find((t) => t.value === row.requestType)?.label ?? row.requestType}</TD>
                  <TD>{row.requestorName}{row.requestorRelationship ? ` (${row.requestorRelationship})` : ""}</TD>
                  <TD>
                    <Badge tone={STATUS_TONE[row.status] ?? "neutral"}>{row.status.replace("_", " ")}</Badge>
                    {row.isOverdue && <Badge tone="critical" className="ml-[6px]">Overdue</Badge>}
                  </TD>
                  <TD className={row.isOverdue ? "text-critical font-medium" : undefined}>
                    {row.dueAt.toLocaleDateString("en-IN")}
                  </TD>
                  <TD>
                    {canCreate && row.status === "pending" && (
                      <form action={updateMrrStatus}>
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="status" value="identity_verified" />
                        <Button type="submit" variant="outline" size="sm">Verify Identity</Button>
                      </form>
                    )}
                    {canCreate && row.status === "identity_verified" && (
                      <form action={updateMrrStatus}>
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="status" value="fulfilled" />
                        <Button type="submit" variant="outline" size="sm">Mark Fulfilled</Button>
                      </form>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </>
  );
}
