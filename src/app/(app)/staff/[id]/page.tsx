import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/panel";
import { BackLink } from "@/components/back-link";
import { Badge } from "@/components/ui/badge";
import { requirePageAccess } from "@/lib/auth";
import { departments, linkableLogins, managerChoices, staffRecord } from "@/lib/staff-data";
import { fmtIsoDate } from "@/lib/staff";
import { StaffForm, type StaffCarried } from "../_components/staff-form";

export const dynamic = "force-dynamic";

/**
 * Edit Staff (hospital feedback step 5a): change a record, its manager or its
 * login, or mark it left with the date. Every change is on the Audit Log.
 */
export default async function EditStaffPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<StaffCarried>;
}) {
  await requirePageAccess();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) notFound();
  const record = await staffRecord(n);
  if (!record) notFound();
  const carried = await searchParams;
  const [depts, managers, logins] = await Promise.all([
    departments(),
    managerChoices(record.reportsTo),
    linkableLogins(record.userId),
  ]);
  return (
    <>
      <PageHeader
        title={`Edit ${record.name}`}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            <span>{record.employeeNo}</span>
            {record.status === "left" ? (
              <Badge tone="neutral" dot>{`Left ${fmtIsoDate(record.leftOn)}`}</Badge>
            ) : (
              <Badge tone="ok" dot>
                Active
              </Badge>
            )}
          </span>
        }
        actions={<BackLink href="/staff">Back to Staff</BackLink>}
      />
      <StaffForm record={record} departments={depts} managers={managers} logins={logins} carried={carried} />
    </>
  );
}
