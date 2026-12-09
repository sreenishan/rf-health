import Link from "next/link";
import { PageHeader, EmptyState, Panel } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Label, Input, Select, Textarea } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { doctorVerificationList } from "@/lib/nmc-data";
import { verifyDoctor } from "@/app/actions/nmc";

export const dynamic = "force-dynamic";

const STATUS_TONE = {
  pending: "warn",
  verified: "ok",
  rejected: "critical",
} as const;

const STATUS_LABEL = {
  pending: "Pending",
  verified: "Verified",
  rejected: "Rejected",
} as const;

export default async function NmcDoctorsPage() {
  const user = await requirePageAccess();
  const doctors = await doctorVerificationList();
  const isAdmin = user.role === "admin";

  return (
    <>
      <PageHeader
        title="Doctor Verification"
        subtitle="Registration numbers and NMC verification status for all consultants"
        breadcrumb={<Link href="/nmc">NMC Compliance</Link>}
      />

      {isAdmin && (
        <Panel title="Update Verification" className="mb-[20px]">
          <form action={verifyDoctor} className="flex flex-wrap gap-[16px] p-[16px]">
            <div className="min-w-[200px] flex-1">
              <Label htmlFor="consultantId">Consultant</Label>
              <Select id="consultantId" name="consultantId" required>
                <option value="">Select consultant…</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} — {d.regNo}</option>
                ))}
              </Select>
            </div>
            <div className="min-w-[160px] flex-none">
              <Label htmlFor="verificationStatus">Status</Label>
              <Select id="verificationStatus" name="verificationStatus" required>
                <option value="pending">Pending</option>
                <option value="verified">Verified</option>
                <option value="rejected">Rejected</option>
              </Select>
            </div>
            <div className="min-w-[200px] flex-1">
              <Label htmlFor="medicalCouncil">Medical Council</Label>
              <Input id="medicalCouncil" name="medicalCouncil" placeholder="e.g. Maharashtra Medical Council" />
            </div>
            <div className="min-w-[140px] flex-none">
              <Label htmlFor="regState">State</Label>
              <Input id="regState" name="regState" placeholder="e.g. Maharashtra" />
            </div>
            <div className="min-w-[140px] flex-none">
              <Label htmlFor="regExpiry">Registration Expiry</Label>
              <Input id="regExpiry" name="regExpiry" type="date" />
            </div>
            <div className="w-full">
              <Label htmlFor="verificationNotes">Notes</Label>
              <Textarea id="verificationNotes" name="verificationNotes" rows={2} placeholder="Verification notes or reasons for rejection…" />
            </div>
            <div className="flex w-full justify-end">
              <Button type="submit" variant="primary">Save Verification</Button>
            </div>
          </form>
        </Panel>
      )}

      <section aria-label="Doctor verification list">
        {doctors.length === 0 ? (
          <EmptyState title="No consultants found." />
        ) : (
          <Card as="div">
            <Table>
              <THead>
                <TR>
                  <TH>Name</TH>
                  <TH>Reg. No.</TH>
                  <TH>Qualification</TH>
                  <TH>Specialty</TH>
                  <TH>Medical Council</TH>
                  <TH>Reg. Expiry</TH>
                  <TH>Status</TH>
                  <TH>Verified By</TH>
                </TR>
              </THead>
              <TBody>
                {doctors.map((doc) => (
                  <TR key={doc.id}>
                    <TD className="font-medium">{doc.name}</TD>
                    <TD className="font-mono text-sm">{doc.regNo}</TD>
                    <TD>{doc.qualification}</TD>
                    <TD>{doc.department}</TD>
                    <TD>{doc.medicalCouncil ?? "—"}</TD>
                    <TD>{doc.regExpiry ?? "—"}</TD>
                    <TD>
                      <Badge tone={STATUS_TONE[doc.verificationStatus as keyof typeof STATUS_TONE] ?? "neutral"}>
                        {STATUS_LABEL[doc.verificationStatus as keyof typeof STATUS_LABEL] ?? doc.verificationStatus}
                      </Badge>
                    </TD>
                    <TD>{doc.verifiedByName ?? "—"}</TD>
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
