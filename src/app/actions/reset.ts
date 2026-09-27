"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { reseed, resetAllowed } from "@/lib/db/bootstrap";
import { authorize, startSession } from "@/lib/auth";
import { flash } from "@/lib/flash";

/**
 * §6 reset button: wipes every table and re-seeds from scratch. Administrator
 * only. Sessions are wiped with everything else, so the administrator who
 * pressed it is signed straight back in (seeded ids are stable).
 */
export async function resetDemo() {
  const user = await authorize(["admin"]);
  await reseed();
  await startSession(user.id);
  await flash("Demo data reset. Every screen is back to the seeded state.");
  revalidatePath("/", "layout");
}
