import Link from "next/link";
import { PageHeader, EmptyState } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Label, Input, Select, Textarea } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { medicalCertificateList } from "@/lib/nmc-data";
import { issueMedicalCertificate } from "@/app/actions/nmc";

export const dynamic = "force-dynamic";

const CERT_TYPES = [
  { value: "fitness_certificate", label: "Fitness Certificate" },
  { value: "sick_leave_certificate", label: "Sick Leave Certificate" },
  { value: "disability_certificate", label: "Disability Certificate" },
  { value: "birth_certificate", label: "Birth Certificate" },
  { value: "death_certificate", label: "Death Certificate" },
  { value: "medico_legal_certificate", label: "Medico-Legal Certificate" },
  { value: "other", label: "Other" },
];

export default async function NmcCertificatesPage() {
  const user = await requirePageAccess();
  const certs = await medicalCertificateList();
  const isDoctor = user.role === "doctor";

  return (
    <>
      <PageHeader
        title="Medical Certificates"
        subtitle="Certificate register with doctor attribution — NMC regulation 7.6"
        breadcrumb={<Link href="/nmc">NMC Compliance</Link>}
      />

      {isDoctor && (
        <Card as="section" aria-label="Issue certificate" className="mb-[20px] p-[16px]">
          <h2 className="mb-[12px] text-body-sm font-medium text-ink">Issue Certificate</h2>
          <form action={issueMedicalCertificate} className="flex flex-wrap gap-[16px]">
            <div className="min-w-[180px] flex-1">
              <Label htmlFor="patientId">Patient ID</Label>
              <Input id="patientId" name="patientId" type="number" required placeholder="Patient ID" />
            </div>
            <div className="min-w-[200px] flex-1">
              <Label htmlFor="certType">Certificate Type</Label>
              <Select id="certType" name="certType" required>
                <option value="">Select type…</option>
                {CERT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </div>
            <div className="min-w-[140px] flex-none">
              <Label htmlFor="validFrom">Valid From</Label>
              <Input id="validFrom" name="validFrom" type="date" required />
            </div>
            <div className="min-w-[140px] flex-none">
              <Label htmlFor="validUntil">Valid Until</Label>
              <Input id="validUntil" name="validUntil" type="date" />
            </div>
            <div className="w-full">
              <Label htmlFor="purpose">Purpose / Findings</Label>
              <Textarea id="purpose" name="purpose" rows={2} placeholder="Clinical findings, purpose of certificate…" />
            </div>
            <div className="flex w-full justify-end">
              <Button type="submit" variant="primary">Issue Certificate</Button>
            </div>
          </form>
        </Card>
      )}

      {certs.length === 0 ? (
        <EmptyState title="No certificates issued yet." />
      ) : (
        <Card as="div">
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH>UHID</TH>
                <TH>Type</TH>
                <TH>Issued By</TH>
                <TH>Issued At</TH>
                <TH>Valid From</TH>
                <TH>Valid Until</TH>
              </TR>
            </THead>
            <TBody>
              {certs.map((cert) => (
                <TR key={cert.id}>
                  <TD className="font-medium">{cert.patientName}</TD>
                  <TD className="font-mono text-sm">{cert.uhid}</TD>
                  <TD>{CERT_TYPES.find((t) => t.value === cert.certType)?.label ?? cert.certType}</TD>
                  <TD>{cert.issuedByName}</TD>
                  <TD>{cert.issuedAt.toLocaleDateString("en-IN")}</TD>
                  <TD>{cert.validFrom}</TD>
                  <TD>{cert.validUntil ?? "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </>
  );
}
