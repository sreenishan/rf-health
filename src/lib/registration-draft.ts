import { cookies } from "next/headers";
import { secureCookies } from "@/lib/deployment";
import { cookieJson } from "@/lib/cookie-json";

/**
 * The registration form as the clerk typed it, held for one round trip when
 * the server stops to ask "is this the same patient?". A cookie rather than
 * query parameters, so a name and phone number never land in a URL, a log or
 * the browser history. http-only and short-lived: it exists only between the
 * refused save and the form re-rendering with the values back in place.
 *
 * Also used when a save is refused because the consent box was not ticked.
 */
const DRAFT_COOKIE = "rf_reg_draft";

export type RegistrationDraft = {
  name: string;
  age: string;
  sex: string;
  phone: string;
  address: string;
  bloodGroup: string;
  allergies: string;
  /**
   * The clerk ticked the consent box on the submission being held. Only ever
   * true when they did, so the form can put back their own tick (after the
   * duplicate warning) and never ticks it on anyone's behalf.
   */
  consent: boolean;
};

export async function saveRegistrationDraft(draft: RegistrationDraft) {
  (await cookies()).set(DRAFT_COOKIE, encodeURIComponent(JSON.stringify(draft)), {
    path: "/patients/new",
    maxAge: 300,
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies(),
  });
}

export async function clearRegistrationDraft() {
  (await cookies()).delete({ name: DRAFT_COOKIE, path: "/patients/new" });
}

export async function readRegistrationDraft(): Promise<RegistrationDraft | null> {
  const raw = (await cookies()).get(DRAFT_COOKIE)?.value;
  if (!raw) return null;
  try {
    const v = JSON.parse(cookieJson(raw)) as Partial<RegistrationDraft>;
    if (typeof v?.name !== "string") return null;
    const s = (k: Exclude<keyof RegistrationDraft, "consent">) => (typeof v[k] === "string" ? (v[k] as string) : "");
    return {
      name: s("name"),
      age: s("age"),
      sex: s("sex"),
      phone: s("phone"),
      address: s("address"),
      bloodGroup: s("bloodGroup"),
      allergies: s("allergies"),
      consent: v.consent === true,
    };
  } catch {
    return null;
  }
}
