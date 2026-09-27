"use server";

import { revalidatePath } from "next/cache";
import { reseed } from "@/lib/db/bootstrap";

/** §6 reset button — wipes every table and re-seeds from scratch. */
export async function resetDemo() {
  await reseed();
  revalidatePath("/", "layout");
}
