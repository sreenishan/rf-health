/**
 * An image address an administrator types (a consultant's photo): only a path
 * on this site, such as /consultants/ramesh-varma.png, or nothing (14 Nov 2026
 * review). A full URL to another server would have every visitor's browser
 * fetch it on Book OPD Visit, telling that server who looked and when, so it
 * is refused, as is anything that could leave the site (//host, a backslash, a
 * scheme, `..`). Pure: unit tested in tests/phase0-rules.spec.ts.
 */
export function isSiteAssetPath(value: string | null | undefined): boolean {
  const v = value?.trim() ?? "";
  if (!v) return false;
  if (!/^\/[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(v)) return false;
  return !v.includes("//") && !v.split("/").some((part) => part === ".." || part === ".");
}

/** The refusal toast for a photo address that is not a path on this site. */
export const PHOTO_PATH_REFUSED =
  "Photo URL: give a path on this site, such as /consultants/ramesh-varma.png, or leave it empty. Nothing was saved.";
