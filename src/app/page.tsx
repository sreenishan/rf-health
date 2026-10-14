import { redirect } from "next/navigation";
import { getSignedIn, landingFor } from "@/lib/auth";
import { ensureSeeded } from "@/lib/db/bootstrap";

export const dynamic = "force-dynamic";

export default async function Home() {
  await ensureSeeded();
  const signedIn = await getSignedIn();
  if (!signedIn) redirect("/login");
  // A password someone else chose is changed before anything else opens.
  redirect(signedIn.passwordChangeRequired ? "/account" : landingFor(signedIn.user.role));
}
