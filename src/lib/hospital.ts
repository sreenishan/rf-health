import { cache } from "react";
import { db, hospitalProfile, first } from "@/lib/db";
import { HOSPITAL } from "@/lib/constants";
import { isLiveSite } from "@/lib/auth";

export type HospitalBrand = {
  name: string;
  tagline: string;
  logoUrl: string;
  /** Demo mode, read from the same row so the shell needs one query, not two. */
  demoMode: boolean;
};

/**
 * The hospital as Masters > Hospital profile describes it, for the shell and
 * dashboard. Memoised per request (React `cache`): the shell reads it and a page
 * rendered in the same request reuses the row. The profile has no tagline
 * column, so the tagline (and anything missing) falls back to `HOSPITAL`.
 */
export const getHospitalBrand = cache(async (): Promise<HospitalBrand> => {
  const row = await db
    .select({ name: hospitalProfile.name, logoUrl: hospitalProfile.logoUrl, demoMode: hospitalProfile.demoMode })
    .from(hospitalProfile)
    .then(first);
  return {
    name: row?.name?.trim() || HOSPITAL.name,
    tagline: HOSPITAL.tagline,
    logoUrl: row?.logoUrl?.trim() || HOSPITAL.logoUrl,
    // Same rule as isDemoMode(): a missing row fails closed on the live site.
    demoMode: row?.demoMode ?? !isLiveSite(),
  };
});
