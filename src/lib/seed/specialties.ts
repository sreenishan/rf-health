/**
 * The specialties the demo hospital is seeded with, each with the note template
 * it uses and whether it performs surgery. Demo data only: the application
 * reads specialties from the Specialties master (`@/lib/specialties`), where the
 * administrator adds more and changes these.
 *
 * Keep in step with the INSERT in drizzle/0009_specialty.sql, which gives an
 * existing database the same four rows.
 */
export const SEED_SPECIALTIES = [
  { name: "General Medicine", templateKey: "general-medicine", performsSurgery: false },
  { name: "Orthopaedics", templateKey: "orthopaedics", performsSurgery: true },
  { name: "Obstetrics & Gynaecology", templateKey: "obstetrics-gynaecology", performsSurgery: true },
  { name: "Paediatrics", templateKey: "paediatrics", performsSurgery: false },
] as const;

/** A seeded specialty's name: what the demo records file their department under. */
export type SeedSpecialty = (typeof SEED_SPECIALTIES)[number]["name"];

/** The note template each seeded specialty's demo notes are written in. */
export const SEED_TEMPLATE: Record<SeedSpecialty, string> = Object.fromEntries(
  SEED_SPECIALTIES.map((s) => [s.name, s.templateKey])
) as Record<SeedSpecialty, string>;
