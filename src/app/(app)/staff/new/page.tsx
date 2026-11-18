import { PageHeader } from "@/components/ui/panel";
import { BackLink } from "@/components/back-link";
import { requirePageAccess } from "@/lib/auth";
import { departments, linkableLogins, managerChoices } from "@/lib/staff-data";
import { StaffForm, type StaffCarried } from "../_components/staff-form";

export const dynamic = "force-dynamic";

/** Add Staff (hospital feedback step 5a): the administrator's (Staff is in the administrator's menu only). */
export default async function NewStaffPage({ searchParams }: { searchParams: Promise<StaffCarried> }) {
  await requirePageAccess();
  const carried = await searchParams;
  const [depts, managers, logins] = await Promise.all([departments(), managerChoices(), linkableLogins()]);
  return (
    <>
      <PageHeader
        title="Add Staff"
        subtitle="A staff record, with or without a login"
        actions={<BackLink href="/staff">Back to Staff</BackLink>}
      />
      <StaffForm departments={depts} managers={managers} logins={logins} carried={carried} />
    </>
  );
}
