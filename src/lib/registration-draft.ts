import { cookies } from "next/headers";

/**
 * The registration form as the clerk typed it, held for one round trip when
 * the server stops to ask "is this the same patient?". A cookie rather than
 * query parameters, so a name and phone number never land in a URL, a log or
 * the browser history. http-only and short-lived: it exists only between the
 * refused save and the form re-rendering with the values back in place.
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
};

export async function saveRegistrationDraft(draft: RegistrationDraft) {
  (await cookies()).set(DRAFT_COOKIE, encodeURIComponent(JSON.stringify(draft)), {
    path: "/patients/new",
    maxAge: 300,
    httpOnly: true,
    sameSite: "lax",
  });
}

export async function clearRegistrationDraft() {
  (await cookies()).delete({ name: DRAFT_COOKIE, path: "/patients/new" });
}

export async function readRegistrationDraft(): Promise<RegistrationDraft | null> {
  const raw = (await cookies()).get(DRAFT_COOKIE)?.value;
  if (!raw) return null;
  try {
    const v = JSON.parse(decodeURIComponent(raw)) as Partial<RegistrationDraft>;
    if (typeof v?.name !== "string") return null;
    const s = (k: keyof RegistrationDraft) => (typeof v[k] === "string" ? (v[k] as string) : "");
    return {
      name: s("name"),
      age: s("age"),
      sex: s("sex"),
      phone: s("phone"),
      address: s("address"),
      bloodGroup: s("bloodGroup"),
      allergies: s("allergies"),
    };
  } catch {
    return null;
  }
}
