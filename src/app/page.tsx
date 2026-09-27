import { redirect } from "next/navigation";
import { getCurrentUser, landingFor } from "@/lib/auth";
import { ensureSeeded } from "@/lib/db/bootstrap";

export const dynamic = "force-dynamic";

export default async function Home() {
  await ensureSeeded();
  const user = await getCurrentUser();
  redirect(user ? landingFor(user.role) : "/login");
}
