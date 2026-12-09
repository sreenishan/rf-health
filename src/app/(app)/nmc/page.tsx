import Link from "next/link";
import { BadgeCheck, FileText, FileClock, ShieldAlert, FileSignature } from "lucide-react";
import { PageHeader } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/auth";
import { nmcDashboardSummary, nmcAuditList } from "@/lib/nmc-data";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

function StatTile({ label, value, tone, href }: { label: string; value: number; tone?: "critical" | "warn" | "ok" | "neutral"; href?: string }) {
  const inner = (
    <>
      <span className="text-label text-ink-3">{label}</span>
      <span className={`text-[28px] font-semibold tabular-nums ${tone === "critical" ? "text-critical" : tone === "warn" ? "text-warn" : tone === "ok" ? "text-ok" : "text-ink"}`}>
        {value}
      </span>
    </>
  );
  if (href) {
    return (
      <Link href={href} className="flex flex-col gap-1 rounded-card border border-line bg-surface p-[16px] hover:bg-surface-2 transition-colors">
        {inner}
      </Link>
    );
  }
  return (
    <div className="flex flex-col gap-1 rounded-card border border-line bg-surface p-[16px]">
      {inner}
    </div>
  );
}

export default async function NmcDashboardPage() {
  await requirePageAccess();
  const [summary, auditRows] = await Promise.all([nmcDashboardSummary(), nmcAuditList(10)]);

  return (
    <>
      <PageHeader
        title="NMC Compliance"
        subtitle="Compliance overview for National Medical Commission requirements"
      />

      <div className="mb-[24px] grid grid-cols-2 gap-[12px] @lg:grid-cols-3 @2xl:grid-cols-6">
        <StatTile label="Unverified Doctors" value={summary.unverifiedDoctors} tone={summary.unverifiedDoctors > 0 ? "warn" : "ok"} href="/nmc/doctors" />
        <StatTile label="Unsigned Notes" value={summary.unsignedNotes} tone={summary.unsignedNotes > 0 ? "warn" : "ok"} href="/nmc/notes" />
        <StatTile label="Prescription Exceptions" value={summary.prescriptionExceptions} tone={summary.prescriptionExceptions > 0 ? "warn" : "ok"} href="/nmc/prescriptions" />
        <StatTile label="Open Record Requests" value={summary.openMrr} tone="neutral" />
        <StatTile label="Overdue Requests" value={summary.overdueMrr} tone={summary.overdueMrr > 0 ? "critical" : "ok"} />
        <StatTile label="Pending Consents" value={summary.consentPending} tone={summary.consentPending > 0 ? "warn" : "ok"} />
      </div>

      <div className="mb-[20px] grid grid-cols-2 gap-[12px] @lg:grid-cols-4">
        {[
          { href: "/nmc/doctors", label: "Doctor Verification", icon: BadgeCheck, desc: "Manage registration and verification status" },
          { href: "/nmc/records", label: "Record Requests", icon: FileClock, desc: "72-hour SLA tracking for record requests" },
          { href: "/nmc/certificates", label: "Certificates", icon: FileText, desc: "Medical certificate register" },
          { href: "/consents", label: "Consents", icon: FileSignature, desc: "General and procedure consent dashboard" },
        ].map(({ href, label, icon: Icon, desc }) => (
          <Link key={href} href={href} className="flex flex-col gap-2 rounded-card border border-line bg-surface p-[16px] hover:bg-surface-2 transition-colors">
            <Icon size={20} className="text-accent" aria-hidden />
            <span className="font-medium text-ink">{label}</span>
            <span className="text-xs text-ink-3">{desc}</span>
          </Link>
        ))}
      </div>

      <section aria-label="Recent NMC audit activity">
        <h2 className="mb-[12px] text-body-sm font-medium text-ink">Recent Audit Activity</h2>
        {auditRows.length === 0 ? (
          <p className="text-sm text-ink-3">No audit events recorded yet.</p>
        ) : (
          <Card as="div">
            <Table>
              <THead>
                <TR>
                  <TH>Event</TH>
                  <TH>Entity</TH>
                  <TH>Performed By</TH>
                  <TH>When</TH>
                </TR>
              </THead>
              <TBody>
                {auditRows.map((row) => (
                  <TR key={row.id}>
                    <TD><Badge tone="neutral">{row.eventType.replace(/_/g, " ")}</Badge></TD>
                    <TD>{row.entityType ? `${row.entityType} #${row.entityId}` : "—"}</TD>
                    <TD>{row.performedByName ?? "—"}</TD>
                    <TD>{row.createdAt.toLocaleString("en-IN")}</TD>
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
