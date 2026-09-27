import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { ensureSeeded } from "@/lib/db/bootstrap";

export const dynamic = "force-dynamic";

const LANDING: Record<string, string> = {
  front_desk: "/opd",
  doctor: "/doctor",
  nurse: "/nurse",
  billing: "/billing",
  admin: "/dashboard",
};

export default async function Home() {
  await ensureSeeded();
  const user = await getCurrentUser();
  redirect(user ? (LANDING[user.role] ?? "/patients") : "/login");
}
