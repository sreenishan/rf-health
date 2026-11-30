/**
 * The specialties the demo hospital is seeded with, each with the note template
 * it uses and whether it performs surgery. Demo data only: the application
 * reads specialties from the Specialties master (`@/lib/specialties`), where the
 * administrator adds more and changes these.
 *
 * Keep in step with the INSERTs in drizzle/0009_specialty.sql (the first four)
 * drizzle/0021_ophthalmology_refraction.sql (Ophthalmology),
 * drizzle/0036_specialty_templates.sql (the four after it) and
 * drizzle/0037_all_specialties.sql (the last twelve), which give an existing
 * database the same rows. Append only: the earlier rows keep their ids.
 */
export const SEED_SPECIALTIES = [
  { name: "General Medicine", templateKey: "general-medicine", performsSurgery: false },
  { name: "Orthopaedics", templateKey: "orthopaedics", performsSurgery: true },
  { name: "Obstetrics & Gynaecology", templateKey: "obstetrics-gynaecology", performsSurgery: true },
  { name: "Paediatrics", templateKey: "paediatrics", performsSurgery: false },
  // Specialty EMR Phase 3: the eye clinic, with its draft ophthalmology template.
  { name: "Ophthalmology", templateKey: "ophthalmology", performsSurgery: true },
  // Owner request, 30 Nov 2026 (migration 0036): four more specialties, each
  // with its own draft template.
  { name: "Cardiology", templateKey: "cardiology", performsSurgery: false },
  { name: "ENT", templateKey: "ent", performsSurgery: true },
  { name: "General Surgery", templateKey: "general-surgery", performsSurgery: true },
  { name: "Dermatology", templateKey: "dermatology", performsSurgery: false },
  // Owner request, 30 Nov 2026 (migration 0037): every clinical department
  // its own draft template. Urology and Dental (its oral and maxillofacial
  // surgeon) operate in theatre, so they are on the surgery planning list.
  { name: "Neurology", templateKey: "neurology", performsSurgery: false },
  { name: "Nephrology", templateKey: "nephrology", performsSurgery: false },
  { name: "Gastroenterology", templateKey: "gastroenterology", performsSurgery: false },
  { name: "Pulmonology", templateKey: "pulmonology", performsSurgery: false },
  { name: "Endocrinology", templateKey: "endocrinology", performsSurgery: false },
  { name: "Rheumatology", templateKey: "rheumatology", performsSurgery: false },
  { name: "Medical Oncology", templateKey: "medical-oncology", performsSurgery: false },
  { name: "Psychiatry", templateKey: "psychiatry", performsSurgery: false },
  { name: "Urology", templateKey: "urology", performsSurgery: true },
  { name: "Dental", templateKey: "dental", performsSurgery: true },
  { name: "Anaesthesiology", templateKey: "anaesthesiology", performsSurgery: false },
  { name: "Physiotherapy", templateKey: "physiotherapy", performsSurgery: false },
] as const;

/** A seeded specialty's name: what the demo records file their department under. */
export type SeedSpecialty = (typeof SEED_SPECIALTIES)[number]["name"];

/** The note template each seeded specialty's demo notes are written in. */
export const SEED_TEMPLATE: Record<SeedSpecialty, string> = Object.fromEntries(
  SEED_SPECIALTIES.map((s) => [s.name, s.templateKey])
) as Record<SeedSpecialty, string>;
