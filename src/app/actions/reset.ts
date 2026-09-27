"use server";

import { revalidatePath } from "next/cache";
import { reseed } from "@/lib/db/bootstrap";
import { flash } from "@/lib/flash";

/** §6 reset button — wipes every table and re-seeds from scratch. */
export async function resetDemo() {
  await reseed();
  await flash("Demo data reset. Every screen is back to the seeded state.");
  revalidatePath("/", "layout");
}
