import { requirePageAccess, landingFor } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/role-labels";
import { NoAccess } from "@/components/no-access";

export const dynamic = "force-dynamic";

/** Where requirePageAccess() sends a role that opened a screen outside its menu. */
export default async function NoAccessPage() {
  const user = await requirePageAccess();
  return <NoAccess roleLabel={ROLE_LABEL[user.role] ?? user.role} home={landingFor(user.role)} />;
}
