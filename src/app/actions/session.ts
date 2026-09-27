"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { AUTH_COOKIE } from "@/lib/auth";

/** Cosmetic login (§3): set a cookie holding the user id. No password check. */
export async function loginAs(userId: number, to = "/") {
  const jar = await cookies();
  jar.set(AUTH_COOKIE, String(userId), { path: "/", httpOnly: false, sameSite: "lax" });
  revalidatePath("/", "layout");
  redirect(to);
}

export async function logout() {
  const jar = await cookies();
  jar.delete(AUTH_COOKIE);
  revalidatePath("/", "layout");
  redirect("/login");
}
