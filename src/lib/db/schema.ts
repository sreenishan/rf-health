import { pgTable, integer, text, boolean, jsonb, serial, timestamp, date, unique, foreignKey, numeric, type AnyPgColumn } from "drizzle-orm/pg-core";
import type { SpecialtyField } from "../templates/specialty-fields";
import type { ClinicalTemplate } from "../templates/types";

/**
 * MONEY CONVENTION — read before touching any billing code.
 * Every monetary column in this schema is an INTEGER number of whole rupees.
 * There are no paise anywhere. This keeps printed bills free of float artefacts
 * (₹20000.00000001) with zero formatting ceremony. Use `round2`-free integer
 * math and the helpers in `@/lib/money` for any share/percentage split.
 *
 * TIME CONVENTION — every timestamp is a Postgres `timestamptz`, surfaced
 * through Drizzle as a JS `Date`.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/* ────────────────────────────────────────────────────────────────────────────
 * THE FIVE CORE TABLES (§4)
 * These carry forward into the real build. Their shape is fixed — do not add,
 * rename, or remove columns here without asking first.
 * ──────────────────────────────────────────────────────────────────────────── */

export const patient = pgTable("patient", {
  id: serial("id").primaryKey(),
  uhid: text("uhid").notNull().unique(),
  name: text("name").notNull(),
  age: integer("age").notNull(),
  sex: text("sex", { enum: ["M", "F", "O"] }).notNull(),
  phone: text("phone").notNull(),
  address: text("address").notNull(),
  bloodGroup: text("blood_group"),
  allergies: text("allergies"),
  createdAt: ts("created_at").notNull(),
});

/**
 * The patient's consent, as confirmed by the clerk who recorded it. Additive:
 * not one of the five core tables, which keep their shape. Written in the same
 * transaction as the patient at registration (see registerPatient), and only
 * ever inserted. `textVersion` names the wording shown on the form and
 * `consentText` keeps that wording verbatim, so a later change of wording never
 * rewrites what an earlier patient agreed to. A patient with no row (every
 * seeded patient, and anyone registered before this existed) has no consent on
 * record; nothing is backfilled.
 */
export const patientConsent = pgTable("patient_consent", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id")
    .notNull()
    .references(() => patient.id),
  purpose: text("purpose").notNull().default("registration"),
  textVersion: text("text_version").notNull(),
  consentText: text("consent_text").notNull(),
  given: boolean("given").notNull(),
  recordedAt: ts("recorded_at").notNull(),
  recordedBy: integer("recorded_by").references(() => appUser.id),
});

/**
 * The patient's Aadhaar number (owner decisions, 24 Nov 2026; migration 0031).
 * Additive: a side table, so `patient` keeps its shape. At most one row per
 * patient, written only when a number is recorded (registration, or Edit
 * Details for an existing patient); a patient with no row has no Aadhaar on
 * record. The number itself is never stored in clear: AES-256-GCM ciphertext
 * with its random IV and auth tag and the version of the key that sealed it
 * (@/lib/aadhaar-crypto), the last four digits for the masked display
 * (XXXX XXXX 1234), and a keyed HMAC-SHA256 of the normalised number, unique,
 * for the duplicate check. CHECKs live in the SQL file.
 */
export const patientIdentity = pgTable("patient_identity", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id")
    .notNull()
    .unique()
    .references(() => patient.id),
  aadhaarCiphertext: text("aadhaar_ciphertext").notNull(),
  aadhaarIv: text("aadhaar_iv").notNull(),
  aadhaarTag: text("aadhaar_tag").notNull(),
  keyVersion: integer("key_version").notNull(),
  aadhaarLast4: text("aadhaar_last4").notNull(),
  aadhaarHmac: text("aadhaar_hmac").notNull().unique(),
  recordedBy: integer("recorded_by")
    .notNull()
    .references(() => appUser.id),
  recordedAt: ts("recorded_at").notNull(),
  updatedBy: integer("updated_by").references(() => appUser.id),
  updatedAt: ts("updated_at"),
});

export const encounter = pgTable("encounter", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id")
    .notNull()
    .references(() => patient.id),
  type: text("type", { enum: ["opd", "ipd"] }).notNull(),
  department: text("department").notNull(),
  consultantId: integer("consultant_id")
    .notNull()
    .references(() => consultant.id),
  startedAt: ts("started_at").notNull(),
  endedAt: ts("ended_at"),
  /**
   * Forward-only lifecycle. See ENCOUNTER_STATUS in @/lib/constants for the
   * canonical ordering and labels — never hardcode these strings in a screen.
   *   waiting → vitals_done → in_consultation → consulted
   *           → admission_advised → admitted → discharged → billed
   * An OPD or casualty visit may instead end as `entered_in_error` or
   * `left_unseen` (see @/lib/visit-closure).
   */
  status: text("status").notNull(),
  /**
   * How a closed visit was closed (migration 0012): the fixed reason, the
   * optional note, who closed it and when. Set once, with the closing status
   * (a CHECK requires the reason, author and time on a closed visit); null on
   * every other visit.
   */
  closedReason: text("closed_reason"),
  closedNote: text("closed_note"),
  closedBy: integer("closed_by").references(() => appUser.id),
  closedAt: ts("closed_at"),
});

export const admission = pgTable("admission", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  admittedAt: ts("admitted_at").notNull(),
  dischargedAt: ts("discharged_at"),
  admissionType: text("admission_type").notNull(),
  attendantName: text("attendant_name"),
  attendantPhone: text("attendant_phone"),
  dischargeType: text("discharge_type"),
  advanceAmount: integer("advance_amount").notNull().default(0),
});

/* ── Surgery / OT scheduling (migration 0008) ────────────────────────────── */

/**
 * A surgery case. tentative -> under_review -> a doctor's decision (fit,
 * not_fit, deferred, investigations); deferred and investigations return to
 * under_review; fit -> scheduled -> completed. Any state that is not final may
 * be cancelled with a reason. Forward-only: a closed case is planned again as
 * a new row. `encounterId` is the visit or admission it belongs to, when there
 * is one. Vocabulary (statuses, decisions, theatres) lives in @/lib/surgery.
 *
 * `specialty` is the surgeon's specialty name when the case was planned, kept
 * so the case reads the same if the specialty is later deactivated or stops
 * performing surgery. `decision*`, `reviewOn`, `investigations*` hold the
 * latest decision; every decision is also kept on its surgery_event.
 */
export const surgery = pgTable("surgery", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  procedureName: text("procedure_name").notNull(),
  surgeonId: integer("surgeon_id").notNull().references(() => consultant.id),
  specialty: text("specialty").notNull(),
  /** A plan, not a booking: nothing is reserved until the case is scheduled. */
  tentativeDate: ts("tentative_date"),
  preferredTheatre: text("preferred_theatre"),
  theatre: text("theatre"),
  scheduledAt: ts("scheduled_at"),
  durationMinutes: integer("duration_minutes"),
  /** Free text as the clinician entered it. */
  anaesthesia: text("anaesthesia"),
  notes: text("notes"),
  /** tentative | under_review | fit | not_fit | deferred | investigations | scheduled | completed | cancelled. */
  status: text("status").notNull().default("tentative"),
  /** Why it was cancelled. Set once, with the cancellation. */
  statusReason: text("status_reason"),
  /** fit | not_fit | deferred | investigations: the latest decision, recorded by a doctor. */
  decision: text("decision"),
  decisionNotes: text("decision_notes"),
  decisionBy: integer("decision_by").references(() => appUser.id),
  decisionAt: ts("decision_at"),
  /** The day a deferred case is to be reviewed again. */
  reviewOn: ts("review_on"),
  /** What a doctor asked for before deciding, as entered. */
  investigationsRequired: text("investigations_required"),
  /** Existing lab or radiology orders of the patient linked to that request. */
  investigationOrders: jsonb("investigation_orders")
    .$type<{ kind: "lab" | "radiology"; orderId: number }[]>()
    .notNull()
    .default([]),
  createdBy: integer("created_by").references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
  /** When the status last moved. */
  statusAt: ts("status_at"),
});

/**
 * Every status move of a surgery (and every reschedule), with who made it.
 * Insert-only. A decision keeps its notes in `reason` and its review-on date,
 * investigations and linked orders in `detail`.
 */
export const surgeryEvent = pgTable("surgery_event", {
  id: serial("id").primaryKey(),
  surgeryId: integer("surgery_id").notNull().references(() => surgery.id),
  fromStatus: text("from_status"),
  toStatus: text("to_status").notNull(),
  reason: text("reason"),
  detail: jsonb("detail").$type<{
    decision?: "fit" | "not_fit" | "deferred" | "investigations";
    reviewOn?: string;
    investigationsRequired?: string;
    orders?: { kind: "lab" | "radiology"; orderId: number }[];
  }>(),
  at: ts("at").notNull(),
  byUser: integer("by_user").references(() => appUser.id),
});

export type Surgery = typeof surgery.$inferSelect;
export type SurgeryEvent = typeof surgeryEvent.$inferSelect;

export const bedOccupancy = pgTable("bed_occupancy", {
  id: serial("id").primaryKey(),
  admissionId: integer("admission_id")
    .notNull()
    .references(() => admission.id),
  bedId: integer("bed_id")
    .notNull()
    .references(() => bed.id),
  fromTs: ts("from_ts").notNull(),
  toTs: ts("to_ts"),
});

export const billLine = pgTable("bill_line", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  category: text("category").notNull(),
  description: text("description").notNull(),
  qty: integer("qty").notNull().default(1),
  rate: integer("rate").notNull(),
  amount: integer("amount").notNull(),
  payerShare: integer("payer_share").notNull().default(0),
  patientShare: integer("patient_share").notNull().default(0),
  createdAt: ts("created_at").notNull(),
});

/* ────────────────────────────────────────────────────────────────────────────
 * SUPPORTING TABLES (§4) — disposable, build simply, no ceremony.
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Specialties master (Masters, Specialties; migration 0009). Consultants,
 * encounters and appointments keep `department` as text holding the specialty's
 * name, with no foreign key, so existing rows and history stay untouched; for
 * the same reason a name never changes after it is created. Names are unique
 * ignoring case (a unique index on lower(name) in the migration).
 *
 * The only specialty-specific behaviour lives here: which note template the
 * specialty's consultations use, whether it performs surgery, and the clinical
 * fields the administrator added to its notes. An inactive specialty is no
 * longer offered when booking or adding consultants, and its fields are no
 * longer asked for.
 */
export const specialty = pgTable("specialty", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  /** A key registered in @/lib/templates; the generic consultation note by default. */
  templateKey: text("template_key").notNull().default("general-consultation"),
  performsSurgery: boolean("performs_surgery").notNull().default(false),
  active: boolean("active").notNull().default(true),
  /**
   * The specialty's own note fields, in order (see @/lib/templates/specialty-fields).
   * Fields are deactivated, never removed, and a key is never reused; each note
   * also keeps a snapshot of the definitions it was written with. Read through
   * `parseSpecialtyFields`, never trusted as is.
   */
  templateFields: jsonb("template_fields").notNull().default([]).$type<SpecialtyField[]>(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const consultant = pgTable("consultant", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  qualification: text("qualification").notNull(),
  regNo: text("reg_no").notNull(),
  /**
   * The consultant's PRIMARY specialty, by name. Since 0020 the full list is
   * `consultant_specialty`; this column is kept equal to the primary's name
   * (saveConsultant writes both in one transaction) so reports, booking
   * filters and every reader that predates 0020 keep working.
   */
  department: text("department").notNull(),
  photoUrl: text("photo_url"),
  /** Consultant, Senior Consultant, Junior Consultant or Resident (0020). Null when not recorded. */
  designation: text("designation"),
  /**
   * Inactive (0020): not offered for new bookings, visits, surgeries or
   * hand-overs; every record already filed with them stays as it is.
   */
  active: boolean("active").notNull().default(true),
  /** NMC verification (0040): pending | verified | rejected. */
  verificationStatus: text("verification_status").notNull().default("pending"),
  medicalCouncil: text("medical_council"),
  regState: text("reg_state"),
  regExpiry: text("reg_expiry"),
  verifiedBy: integer("verified_by").references(() => appUser.id),
  verifiedAt: ts("verified_at"),
  verificationNotes: text("verification_notes"),
});

/**
 * The specialties a consultant practises (migration 0020; Specialty EMR Phase
 * 2, owner approved). One row per consultant and specialty; exactly one
 * primary per consultant (a partial unique index in SQL), whose name is
 * mirrored in `consultant.department`. A specialty is withdrawn by setting
 * `active` false, never by deleting the row. Backfilled by 0020 from
 * `consultant.department` as each consultant's primary.
 */
export const consultantSpecialty = pgTable(
  "consultant_specialty",
  {
    id: serial("id").primaryKey(),
    consultantId: integer("consultant_id")
      .notNull()
      .references(() => consultant.id),
    specialtyId: integer("specialty_id")
      .notNull()
      .references(() => specialty.id),
    isPrimary: boolean("is_primary").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [unique("consultant_specialty_consultant_specialty_unique").on(t.consultantId, t.specialtyId)]
);

export const ward = pgTable("ward", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  roomType: text("room_type").notNull(),
  dailyRate: integer("daily_rate").notNull(),
});

export const bed = pgTable("bed", {
  id: serial("id").primaryKey(),
  wardId: integer("ward_id")
    .notNull()
    .references(() => ward.id),
  bedNumber: text("bed_number").notNull(),
  /**
   * vacant → occupied → cleaning (on discharge) → vacant. A vacant bed can also
   * be reserved for a pending admission request, or taken out to maintenance.
   */
  status: text("status", { enum: ["vacant", "occupied", "reserved", "cleaning", "maintenance"] })
    .notNull()
    .default("vacant"),
  /** Maintenance reason, or a housekeeping note. Cleared when the bed returns to vacant. */
  statusNote: text("status_note"),
  /** When the bed entered its current status. */
  statusSince: ts("status_since"),
  /** The admission request a reserved bed is held for. */
  reservedEncounterId: integer("reserved_encounter_id").references(() => encounter.id),
});

export const service = pgTable("service", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  rate: integer("rate").notNull(),
});

export const payer = pgTable("payer", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type", { enum: ["cash", "tpa", "corporate"] }).notNull(),
  copayPercent: integer("copay_percent").notNull().default(0),
  coveredRoomRate: integer("covered_room_rate").notNull().default(0),
});

/**
 * Every clinical template definition a note has been signed in (migration
 * 0019; Specialty EMR Phase 1, owner approved). Written once per content hash
 * when the first note in that version is signed, in the same transaction, and
 * never changed: a signed note reads in its stored definition whatever the
 * template JSON in the code has become since. Only ever inserted.
 */
export const clinicalTemplateVersion = pgTable(
  "clinical_template_version",
  {
    id: serial("id").primaryKey(),
    templateKey: text("template_key").notNull(),
    version: integer("version").notNull(),
    /** SHA-256 of the definition's canonical JSON (`templateHash` in @/lib/templates). */
    contentHash: text("content_hash").notNull().unique(),
    definition: jsonb("definition").notNull().$type<ClinicalTemplate>(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [unique("clinical_template_version_key_version_unique").on(t.templateKey, t.version)]
);

export const clinicalNote = pgTable("clinical_note", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  templateKey: text("template_key").notNull(),
  /**
   * Field values by key, all strings. A note with specialty fields also holds
   * `_specialty` (the section title) and `_fields` (the JSON text of the field
   * definitions it was written with); see readFieldSnapshot. Keys starting with
   * "_" are never field values.
   */
  payload: jsonb("payload").notNull().$type<Record<string, string>>(),
  authoredBy: integer("authored_by").references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
  signed: boolean("signed").notNull().default(false),
  /**
   * A ward round note a nurse entered on a doctor's behalf (migration 0018;
   * hospital feedback round 1, 1.4). `enteredBy`: the nurse's login; null
   * means the author entered it. `onBehalfOf`: the consultant who dictated it,
   * always set with `enteredBy`. Such a note is stored unsigned with no
   * author until a doctor confirms it: `confirmedBy` and `confirmedAt`, set
   * together, once (the note is then signed and `authoredBy` is that doctor).
   */
  enteredBy: integer("entered_by").references(() => appUser.id),
  onBehalfOf: integer("on_behalf_of").references(() => consultant.id),
  confirmedBy: integer("confirmed_by").references(() => appUser.id),
  confirmedAt: ts("confirmed_at"),
  /**
   * The template definition the note was signed in (migration 0019). NULL on
   * every note signed before 0019: those read in the current template JSON.
   */
  templateVersionId: integer("template_version_id"),
  /** NMC (0040): when this note was signed and by whom. */
  signedAt: ts("signed_at"),
  signedBy: integer("signed_by").references(() => appUser.id),
  /** Addendum support (0040): points to the original signed note this annotates. */
  parentNoteId: integer("parent_note_id").references((): AnyPgColumn => clinicalNote.id),
  addendumReason: text("addendum_reason"),
}, (t) => [
  // Named here: drizzle-kit's own name for it is 65 characters, past the 63 Postgres keeps.
  foreignKey({
    name: "clinical_note_template_version_fk",
    columns: [t.templateVersionId],
    foreignColumns: [clinicalTemplateVersion.id],
  }),
]);

export const labOrder = pgTable("lab_order", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  testName: text("test_name").notNull(),
  rate: integer("rate").notNull(),
  orderedAt: ts("ordered_at").notNull(),
  /**
   * The amended marker (migration 0015; GAP-008): set when a released result
   * on this order is amended, to the latest amendment's time and login. Null:
   * never amended. Every screen and the printed report read it to say
   * "Amended"; the values and their history are in `lab_result_revision`.
   */
  amendedAt: ts("amended_at"),
  amendedBy: integer("amended_by").references(() => appUser.id),
  /** The doctor's login that ordered it (migration 0018). Null on orders raised before 0018. */
  orderedBy: integer("ordered_by").references(() => appUser.id),
});

export const prescription = pgTable("prescription", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  /** As printed: the drug master's label for a line chosen from it, else what the prescriber wrote. */
  drugName: text("drug_name").notNull(),
  dose: text("dose").notNull(),
  frequency: text("frequency").notNull(),
  duration: text("duration").notNull(),
  /** In the drug's dispensing unit (tablets, vials, bottles...). */
  quantity: integer("quantity").notNull(),
  orderedAt: ts("ordered_at").notNull(),
  /**
   * The drug-master item the prescriber chose on the pad (migration 0010).
   * Null on a line written before 0010 and on a drug the pharmacy does not stock.
   */
  drugId: integer("drug_id").references(() => drug.id),
  /**
   * On a line without `drugId`: the stock item the pharmacist explicitly chose
   * for it at the counter, who chose it and when. Never inferred.
   */
  mappedDrugId: integer("mapped_drug_id").references(() => drug.id),
  mappedBy: integer("mapped_by").references(() => appUser.id),
  mappedAt: ts("mapped_at"),
  /** NMC (0040): the doctor who prescribed this line; null on lines before 0040. */
  prescribedBy: integer("prescribed_by").references(() => appUser.id),
});

export const vitals = pgTable("vitals", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  bp: text("bp"),
  pulse: text("pulse"),
  temp: text("temp"),
  spo2: text("spo2"),
  weight: text("weight"),
  recordedAt: ts("recorded_at").notNull(),
  /** The signed-in login that recorded the set (migration 0010). Null before 0010. */
  recordedBy: integer("recorded_by").references(() => appUser.id),
});

/**
 * A refraction work-up on an eye clinic visit (migration 0021; Specialty EMR
 * Phase 3, owner approved), recorded by a refractionist or a doctor from the
 * Refraction Queue, like a vitals set from the nurse's queue. Only ever
 * inserted: a repeat reading is a new row, the latest one is shown. Right eye
 * (OD) and left eye (OS) side by side. Visual acuity is a Snellen value or
 * CF / HM / PL / NPL (`VA_OPTIONS` in @/lib/refraction); powers are dioptres
 * in 0.25 steps (numeric(5,2), read as text); the axis is in degrees; the
 * pressure in mmHg. The CHECKs hold the ranges (axis 0 to 180, pressure 0 to
 * 80, sphere and cylinder within +/-30, add 0 to +10).
 */
export const refraction = pgTable("refraction", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  recordedBy: integer("recorded_by")
    .notNull()
    .references(() => appUser.id),
  recordedAt: ts("recorded_at").notNull().defaultNow(),
  odUnaidedVa: text("od_unaided_va"),
  osUnaidedVa: text("os_unaided_va"),
  odPinholeVa: text("od_pinhole_va"),
  osPinholeVa: text("os_pinhole_va"),
  odSphere: numeric("od_sphere", { precision: 5, scale: 2 }),
  osSphere: numeric("os_sphere", { precision: 5, scale: 2 }),
  odCylinder: numeric("od_cylinder", { precision: 5, scale: 2 }),
  osCylinder: numeric("os_cylinder", { precision: 5, scale: 2 }),
  odAxis: integer("od_axis"),
  osAxis: integer("os_axis"),
  odAdd: numeric("od_add", { precision: 5, scale: 2 }),
  osAdd: numeric("os_add", { precision: 5, scale: 2 }),
  odBcva: text("od_bcva"),
  osBcva: text("os_bcva"),
  iopOd: integer("iop_od"),
  iopOs: integer("iop_os"),
  iopMethod: text("iop_method"),
  notes: text("notes"),
});

export const nursingNote = pgTable("nursing_note", {
  id: serial("id").primaryKey(),
  admissionId: integer("admission_id")
    .notNull()
    .references(() => admission.id),
  note: text("note").notNull(),
  shift: text("shift").notNull(),
  recordedAt: ts("recorded_at").notNull(),
  /** The signed-in login that wrote the note (migration 0010). Null before 0010. */
  recordedBy: integer("recorded_by").references(() => appUser.id),
});

export const hospitalProfile = pgTable("hospital_profile", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  phone: text("phone").notNull(),
  email: text("email").notNull(),
  logoUrl: text("logo_url"),
  regNo: text("reg_no").notNull(),
  gstin: text("gstin").notNull(),
  /**
   * Demo mode: one-click profiles on the login page and the header role
   * switcher. Off means every sign-in needs a username and password.
   */
  demoMode: boolean("demo_mode").notNull().default(true),
});

/* ────────────────────────────────────────────────────────────────────────────
 * DEMO PLUMBING — not in §4. Additive only; the five core tables above are
 * deliberately untouched.
 * ──────────────────────────────────────────────────────────────────────────── */

/** Cosmetic auth. Clicking a row on /login sets a cookie holding this id. */
export const appUser = pgTable("app_user", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  role: text("role", {
    enum: [
      "front_desk",
      "doctor",
      "nurse",
      "billing",
      "lab",
      "radiology",
      "pharmacy",
      "insurance",
      "mrd",
      "admin",
      // Specialty EMR Phase 3 (owner approved): records refraction for eye clinics.
      "refractionist",
      // Owner decision 30 Nov 2026: a non-clinical employee (housekeeping,
      // stores, IT, kitchen and the like). Self-service screens only; never
      // a patient record. The column is plain text (no CHECK on the role),
      // so the database needs no change for it.
      "staff",
      // Hospital Operations (0038): dedicated roles for Laundry and
      // Housekeeping management. Plain text column — no SQL migration needed.
      "laundry_supervisor",
      "laundry_staff",
      "housekeeping_supervisor",
      "housekeeping_staff",
    ],
  }).notNull(),
  /** Set for the doctor logins so a consultation can be attributed. */
  consultantId: integer("consultant_id").references(() => consultant.id),
  /** Sign-in name. Unique; lower case. */
  username: text("username").unique(),
  /** scrypt$<salt>$<hash>, never the password itself. Null = cannot sign in with a password. */
  passwordHash: text("password_hash"),
  /** False = disabled by an administrator: no sign-in, and any open session stops working. */
  active: boolean("active").default(true).notNull(),
  /**
   * The password was chosen by someone else: the seed, or an administrator
   * creating or resetting the login (migration 0011). A password sign-in then
   * opens only My Account until the user chooses their own. Null before 0011
   * reads as false.
   */
  mustChangePassword: boolean("must_change_password").default(false),
});

/** A signed-in browser. The cookie holds the random id; nothing else. */
export const session = pgTable("session", {
  id: text("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
  /** How it started (migration 0011): a password, or one-click in demo mode. Null before 0011. */
  method: text("method", { enum: ["password", "one_click"] }),
});

/**
 * Failed username-and-password sign-ins. signIn counts the recent rows for a
 * username to slow password guessing, and clears them on the next successful
 * sign-in. Holds the username as typed and the time, never a password.
 */
export const signInFailure = pgTable("sign_in_failure", {
  id: serial("id").primaryKey(),
  username: text("username").notNull(),
  at: ts("at").notNull(),
});

/**
 * Which payer is footing an encounter. Lives outside `encounter` so the five
 * core tables keep exactly the shape §4 specifies.
 */
export const encounterPayer = pgTable("encounter_payer", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  payerId: integer("payer_id")
    .notNull()
    .references(() => payer.id),
  policyNo: text("policy_no"),
});

/**
 * Ledger of what has already been posted to a bill, so the "unbilled items"
 * screen (§5.10) can compute its list exactly rather than string-matching
 * descriptions — and so a clerk cannot double-post a charge mid-demo.
 * sourceKind: 'consultation' | 'lab' | 'bed_day' ; sourceId is that row's id
 * (for bed_day, the stay's FIRST bed_occupancy id with the 24-hour block index,
 * "<occupancy>:<i>"; see @/lib/room-rent).
 */
export const billPosting = pgTable("bill_posting", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  sourceKind: text("source_kind").notNull(),
  sourceId: text("source_id").notNull(),
  billLineId: integer("bill_line_id")
    .notNull()
    .references(() => billLine.id),
});

/* ────────────────────────────────────────────────────────────────────────────
 * HMIS MODULES
 * The five core tables above keep exactly the shape they were specified with.
 * Everything a fuller General Medicine HMIS needs hangs off them additively.
 * ──────────────────────────────────────────────────────────────────────────── */

/* ── Scheduling ──────────────────────────────────────────────────────────── */

/**
 * A booked OPD slot. Forward-only like everything else: an appointment is
 * booked, the patient arrives, and arrival creates the encounter that the OPD
 * queue then carries. `encounterId` is the link back once that has happened.
 */
export const appointment = pgTable("appointment", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  consultantId: integer("consultant_id").notNull().references(() => consultant.id),
  department: text("department").notNull(),
  slotAt: ts("slot_at").notNull(),
  /**
   * booked → (confirmed) → arrived → seen, or a terminal cancelled / no_show.
   * Never moves backwards; a cancelled or missed slot is rebooked as a new row.
   */
  status: text("status").notNull().default("booked"),
  reason: text("reason"),
  /** Why the slot was cancelled. Set once, with the cancellation. */
  cancelReason: text("cancel_reason"),
  /** When the status last moved (confirmed, cancelled, no-show, arrived, seen). */
  statusAt: ts("status_at"),
  encounterId: integer("encounter_id").references(() => encounter.id),
  createdAt: ts("created_at").notNull(),
});

/**
 * A review the consultant asked for at the end of a consultation, and how it
 * was kept. Forward-only: recommended → booked (an appointment holds it) →
 * attended (that appointment's patient arrived), or recommended | booked →
 * cancelled with a reason. `dueOn` is the local (IST) midnight of the due day,
 * as every other "day" in the app is stored. Overdue is derived, never stored.
 * One follow-up per appointment (partial unique index in migration 0007).
 */
export const followUp = pgTable("follow_up", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  /** The consultation that recommended it. */
  encounterId: integer("encounter_id").notNull().references(() => encounter.id),
  consultantId: integer("consultant_id").notNull().references(() => consultant.id),
  dueOn: ts("due_on").notNull(),
  instructions: text("instructions").notNull(),
  /** recommended | booked | attended | cancelled */
  status: text("status").notNull().default("recommended"),
  appointmentId: integer("appointment_id").references(() => appointment.id),
  cancelReason: text("cancel_reason"),
  createdBy: integer("created_by").references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
  /** When the status last moved (booked, attended, cancelled). */
  statusAt: ts("status_at"),
});

export type FollowUp = typeof followUp.$inferSelect;

/** Casualty triage. An emergency arrival is still an encounter; this is the
 *  acuity assessment recorded against it at the door. */
export const triage = pgTable("triage", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id").notNull().references(() => encounter.id),
  /** red = immediate, amber = urgent, green = standard. */
  level: text("level", { enum: ["red", "amber", "green"] }).notNull(),
  complaint: text("complaint").notNull(),
  arrivalMode: text("arrival_mode"),
  arrivedAt: ts("arrived_at").notNull(),
  triagedBy: integer("triaged_by").references(() => appUser.id),
});

/* ── Laboratory ──────────────────────────────────────────────────────────── */

/** Sample collection — the step between a doctor ordering and a lab resulting. */
export const labSample = pgTable("lab_sample", {
  id: serial("id").primaryKey(),
  labOrderId: integer("lab_order_id").notNull().references(() => labOrder.id),
  sampleNo: text("sample_no").notNull(),
  specimen: text("specimen").notNull(),
  collectedAt: ts("collected_at").notNull(),
  collectedBy: integer("collected_by").references(() => appUser.id),
});

/**
 * One analyte of one order. A panel such as CBP produces several rows.
 * `flag` is derived at entry against the reference range and stored, so the
 * printed report and the screen can never disagree about what was abnormal.
 */
export const labResult = pgTable("lab_result", {
  id: serial("id").primaryKey(),
  labOrderId: integer("lab_order_id").notNull().references(() => labOrder.id),
  analyte: text("analyte").notNull(),
  value: text("value").notNull(),
  unit: text("unit"),
  refRange: text("ref_range"),
  flag: text("flag", { enum: ["low", "normal", "high", "critical"] }).notNull().default("normal"),
  enteredAt: ts("entered_at").notNull(),
  enteredBy: integer("entered_by").references(() => appUser.id),
  /** Set once a pathologist releases the report. Unvalidated results never print. */
  validatedAt: ts("validated_at"),
  validatedBy: integer("validated_by").references(() => appUser.id),
});

/**
 * One change to one lab value (migration 0015; GAP-008, an owner-approved
 * exception to forward-only). `lab_result.value` and `flag` hold the value in
 * force; every change to them writes one row here, in the same transaction:
 * the value and flag before and after, whether it was a correction before the
 * report was released or an amendment after, the reason, who and when.
 * Nothing is deleted: the first row's `oldValue` is the value first entered
 * (or, for the first amendment, the value first released). Only ever inserted.
 */
export const labResultRevision = pgTable("lab_result_revision", {
  id: serial("id").primaryKey(),
  labOrderId: integer("lab_order_id").notNull().references(() => labOrder.id),
  labResultId: integer("lab_result_id").notNull().references(() => labResult.id),
  analyte: text("analyte").notNull(),
  /** before_release | after_release (REVISION_STAGES in @/lib/result-corrections). */
  stage: text("stage", { enum: ["before_release", "after_release"] }).notNull(),
  /** Null: the analyte had no value on record (an optional text left blank at entry). */
  oldValue: text("old_value"),
  newValue: text("new_value").notNull(),
  oldFlag: text("old_flag", { enum: ["low", "normal", "high", "critical"] }),
  newFlag: text("new_flag", { enum: ["low", "normal", "high", "critical"] }).notNull(),
  /** One of LAB_CORRECTION_REASONS in @/lib/constants. */
  reason: text("reason").notNull(),
  note: text("note"),
  revisedBy: integer("revised_by").notNull().references(() => appUser.id),
  revisedAt: ts("revised_at").notNull(),
});

/* ── Radiology ───────────────────────────────────────────────────────────── */

export const radiologyOrder = pgTable("radiology_order", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id").notNull().references(() => encounter.id),
  studyName: text("study_name").notNull(),
  modality: text("modality").notNull(),
  rate: integer("rate").notNull(),
  clinicalHistory: text("clinical_history"),
  orderedAt: ts("ordered_at").notNull(),
  /** ordered → performed → reported. */
  status: text("status").notNull().default("ordered"),
  performedAt: ts("performed_at"),
  /**
   * The doctor's login that ordered it from a consultation or the ward
   * (migration 0018). Null on orders raised before 0018 and on a study the
   * radiology desk raised itself: the desk is not the ordering doctor.
   */
  orderedBy: integer("ordered_by").references(() => appUser.id),
});

export const radiologyReport = pgTable("radiology_report", {
  id: serial("id").primaryKey(),
  radiologyOrderId: integer("radiology_order_id").notNull().references(() => radiologyOrder.id),
  technique: text("technique"),
  findings: text("findings").notNull(),
  impression: text("impression").notNull(),
  reportedAt: ts("reported_at").notNull(),
  reportedBy: integer("reported_by").references(() => consultant.id),
});

/**
 * A signed, dated addendum to a signed radiology report (migration 0015;
 * GAP-008, an owner-approved exception to forward-only). The report's own text
 * never changes; each addendum is shown beneath it, in order, with its reason,
 * who signed it and when. `signedBy` is the radiologist whose name it carries
 * (chosen as for the report); `recordedBy` the login that entered it. Only
 * ever inserted.
 */
export const radiologyAddendum = pgTable("radiology_addendum", {
  id: serial("id").primaryKey(),
  radiologyOrderId: integer("radiology_order_id").notNull().references(() => radiologyOrder.id),
  radiologyReportId: integer("radiology_report_id").notNull().references(() => radiologyReport.id),
  /** One of ADDENDUM_REASONS in @/lib/constants. */
  reason: text("reason").notNull(),
  text: text("text").notNull(),
  signedBy: integer("signed_by").notNull().references(() => consultant.id),
  recordedBy: integer("recorded_by").notNull().references(() => appUser.id),
  signedAt: ts("signed_at").notNull(),
});

/* ── Pharmacy and stores ─────────────────────────────────────────────────── */

export const drug = pgTable("drug", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  form: text("form").notNull(),
  strength: text("strength"),
  /** Whole rupees per dispensing unit, same convention as everywhere else. */
  unitRate: integer("unit_rate").notNull(),
  reorderLevel: integer("reorder_level").notNull().default(0),
  scheduleClass: text("schedule_class"),
});

export const drugBatch = pgTable("drug_batch", {
  id: serial("id").primaryKey(),
  drugId: integer("drug_id").notNull().references(() => drug.id),
  batchNo: text("batch_no").notNull(),
  expiryAt: ts("expiry_at").notNull(),
  qtyOnHand: integer("qty_on_hand").notNull().default(0),
});

/** A pharmacy issue against a prescription. Billed as a Pharmacy bill line. */
export const dispense = pgTable("dispense", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id").notNull().references(() => encounter.id),
  prescriptionId: integer("prescription_id").references(() => prescription.id),
  drugId: integer("drug_id").notNull().references(() => drug.id),
  batchId: integer("batch_id").references(() => drugBatch.id),
  qty: integer("qty").notNull(),
  rate: integer("rate").notNull(),
  amount: integer("amount").notNull(),
  dispensedAt: ts("dispensed_at").notNull(),
  dispensedBy: integer("dispensed_by").references(() => appUser.id),
});

/** Ward stock request. requested → issued. */
export const wardIndent = pgTable("ward_indent", {
  id: serial("id").primaryKey(),
  wardId: integer("ward_id").notNull().references(() => ward.id),
  drugId: integer("drug_id").notNull().references(() => drug.id),
  qtyRequested: integer("qty_requested").notNull(),
  qtyIssued: integer("qty_issued"),
  status: text("status").notNull().default("requested"),
  requestedAt: ts("requested_at").notNull(),
  issuedAt: ts("issued_at"),
});

/* ── Insurance ───────────────────────────────────────────────────────────── */

/** Pre-authorisation sought from a payer before or during an admission. */
export const preauth = pgTable("preauth", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id").notNull().references(() => encounter.id),
  payerId: integer("payer_id").notNull().references(() => payer.id),
  requestNo: text("request_no").notNull(),
  diagnosis: text("diagnosis").notNull(),
  estimatedAmount: integer("estimated_amount").notNull(),
  approvedAmount: integer("approved_amount"),
  /** requested → approved | partially_approved | rejected. */
  status: text("status").notNull().default("requested"),
  requestedAt: ts("requested_at").notNull(),
  decidedAt: ts("decided_at"),
  remarks: text("remarks"),
});

/** The claim raised against the payer once the bill is final. */
export const claim = pgTable("claim", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id").notNull().references(() => encounter.id),
  payerId: integer("payer_id").notNull().references(() => payer.id),
  claimNo: text("claim_no").notNull(),
  claimedAmount: integer("claimed_amount").notNull(),
  settledAmount: integer("settled_amount"),
  disallowedAmount: integer("disallowed_amount"),
  /** submitted → queried → settled | rejected. */
  status: text("status").notNull().default("submitted"),
  submittedAt: ts("submitted_at").notNull(),
  settledAt: ts("settled_at"),
  remarks: text("remarks"),
});

/* ── Medical records ─────────────────────────────────────────────────────── */

export const icdCode = pgTable("icd_code", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  title: text("title").notNull(),
  chapter: text("chapter").notNull(),
});

/** ICD-10 coding of a finished encounter, done by medical records. */
export const encounterDiagnosis = pgTable("encounter_diagnosis", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id").notNull().references(() => encounter.id),
  icdCodeId: integer("icd_code_id").notNull().references(() => icdCode.id),
  diagnosisType: text("diagnosis_type", { enum: ["primary", "secondary"] })
    .notNull()
    .default("primary"),
  codedAt: ts("coded_at").notNull(),
  codedBy: integer("coded_by").references(() => appUser.id),
});

export type Appointment = typeof appointment.$inferSelect;
export type Triage = typeof triage.$inferSelect;
export type LabSample = typeof labSample.$inferSelect;
export type LabResult = typeof labResult.$inferSelect;
export type LabResultRevision = typeof labResultRevision.$inferSelect;
export type RadiologyOrder = typeof radiologyOrder.$inferSelect;
export type RadiologyReport = typeof radiologyReport.$inferSelect;
export type RadiologyAddendum = typeof radiologyAddendum.$inferSelect;
export type Drug = typeof drug.$inferSelect;
export type DrugBatch = typeof drugBatch.$inferSelect;
export type Dispense = typeof dispense.$inferSelect;
export type WardIndent = typeof wardIndent.$inferSelect;
export type Preauth = typeof preauth.$inferSelect;
export type Claim = typeof claim.$inferSelect;
export type IcdCode = typeof icdCode.$inferSelect;
export type EncounterDiagnosis = typeof encounterDiagnosis.$inferSelect;

export type Patient = typeof patient.$inferSelect;
export type Encounter = typeof encounter.$inferSelect;
export type Admission = typeof admission.$inferSelect;
export type BedOccupancy = typeof bedOccupancy.$inferSelect;
export type BillLine = typeof billLine.$inferSelect;
export type Consultant = typeof consultant.$inferSelect;
export type ConsultantSpecialty = typeof consultantSpecialty.$inferSelect;
export type Specialty = typeof specialty.$inferSelect;
export type Ward = typeof ward.$inferSelect;
export type Bed = typeof bed.$inferSelect;
export type Service = typeof service.$inferSelect;
export type Payer = typeof payer.$inferSelect;
export type ClinicalNote = typeof clinicalNote.$inferSelect;
export type ClinicalTemplateVersion = typeof clinicalTemplateVersion.$inferSelect;
export type Refraction = typeof refraction.$inferSelect;
export type LabOrder = typeof labOrder.$inferSelect;
export type Prescription = typeof prescription.$inferSelect;
export type Vitals = typeof vitals.$inferSelect;
export type NursingNote = typeof nursingNote.$inferSelect;
export type HospitalProfile = typeof hospitalProfile.$inferSelect;
export type AppUser = typeof appUser.$inferSelect;
export type EncounterPayer = typeof encounterPayer.$inferSelect;
export type BillPosting = typeof billPosting.$inferSelect;

/* ────────────────────────────────────────────────────────────────────────────
 * CORRECTIONS AND AUDIT
 * Records are corrected, never silently overwritten: every change leaves an
 * audit row with who, when, what changed (old → new) and why.
 * ──────────────────────────────────────────────────────────────────────────── */

export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  at: ts("at").notNull(),
  userId: integer("user_id").references(() => appUser.id),
  /** patient | appointment | clinical_note | bill */
  entity: text("entity").notNull(),
  entityId: integer("entity_id").notNull(),
  /** The patient the record belongs to, so a patient's history is one query. */
  patientId: integer("patient_id").references(() => patient.id),
  /** updated | rescheduled | addendum | voided */
  action: text("action").notNull(),
  summary: text("summary").notNull(),
  changes: jsonb("changes")
    .$type<{ field: string; from: string | null; to: string | null }[]>()
    .notNull(),
  reason: text("reason"),
});

/**
 * Security and administrative events (HMIS-019, migration 0011): sign-ins and
 * refused sign-ins, sign-outs, logins created or changed (role, disable,
 * enable, password reset), own password changes, demo mode, Reset Demo and
 * every masters change. Only ever inserted. Never holds a password or a hash.
 */
export const securityEvent = pgTable("security_event", {
  id: serial("id").primaryKey(),
  at: ts("at").notNull(),
  /** See SECURITY_ACTIONS in @/lib/security-events. */
  action: text("action").notNull(),
  /** Who did it. Null when nobody was signed in (a refused or one-click sign-in). */
  actorId: integer("actor_id").references(() => appUser.id),
  /** The login the event is about, when there is one. */
  targetUserId: integer("target_user_id").references(() => appUser.id),
  /** For masters changes: which master (service, ward, ...) and which row. */
  entity: text("entity"),
  entityId: integer("entity_id"),
  summary: text("summary").notNull(),
  changes: jsonb("changes")
    .$type<{ field: string; from: string | null; to: string | null }[]>()
    .notNull()
    .default([]),
  /** The request's address and browser, as the platform reported them. */
  ip: text("ip"),
  userAgent: text("user_agent"),
});

/** A signed correction appended to a signed clinical note. The note itself never changes. */
export const noteAddendum = pgTable("note_addendum", {
  id: serial("id").primaryKey(),
  noteId: integer("note_id")
    .notNull()
    .references(() => clinicalNote.id),
  text: text("text").notNull(),
  authoredBy: integer("authored_by").references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
});

/** A final bill that was voided. The encounter reopens and a revised bill follows. */
export const billVoid = pgTable("bill_void", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  billNo: text("bill_no").notNull(),
  gross: integer("gross").notNull(),
  reason: text("reason").notNull(),
  voidedBy: integer("voided_by").references(() => appUser.id),
  voidedAt: ts("voided_at").notNull(),
});

/**
 * A charge line reversed on a voided bill (migration 0013; GAP-010, an
 * owner-approved exception to forward-only). While a final bill is voided and
 * its visit reopened, a billing user may reverse one charge line with a reason:
 * the reversal is a NEW `bill_line` (`reversalLineId`) carrying the original's
 * qty, amount and shares negated, and this row links it to the line it
 * reverses (`billLineId`). Nothing is deleted or edited: both lines stay on the
 * bill and every total, being a sum of the lines, nets them. A side table, like
 * `bill_posting`, so `bill_line` keeps its shape. A line is reversed at most
 * once and a reversal is never reversed (unique indexes, and reverseBillLine).
 * Only ever inserted.
 */
export const billLineReversal = pgTable("bill_line_reversal", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  /** The line reversed. */
  billLineId: integer("bill_line_id")
    .notNull()
    .references(() => billLine.id),
  /** The negative line written to reverse it. */
  reversalLineId: integer("reversal_line_id")
    .notNull()
    .references(() => billLine.id),
  /** One of REVERSAL_REASONS in @/lib/constants. */
  reason: text("reason").notNull(),
  /** Optional free-text detail, as entered. */
  note: text("note"),
  reversedBy: integer("reversed_by").references(() => appUser.id),
  reversedAt: ts("reversed_at").notNull(),
});

/**
 * A move of an admitted patient to another bed (migration 0014; GAP-005, owner
 * decision). The move itself is in the occupancy ledger: the stay's open
 * `bed_occupancy` row is closed (`to_ts`) and a new one opens on the new bed at
 * the same instant, as discharge closes one. This row links the two
 * occupancies and keeps why (a reason from BED_TRANSFER_REASONS in
 * @/lib/constants, an optional note), who and when. A side table, like
 * `bill_line_reversal`, so `bed_occupancy` (one of the five core tables) keeps
 * its shape. Only ever inserted (transferBed in src/app/actions/transfers.ts).
 * An occupancy is left by at most one move and opened by at most one (unique
 * indexes), so a move sent twice cannot move the patient twice.
 */
export const bedTransfer = pgTable("bed_transfer", {
  id: serial("id").primaryKey(),
  admissionId: integer("admission_id")
    .notNull()
    .references(() => admission.id),
  /** The occupancy the move closed (the bed the patient left). */
  fromOccupancyId: integer("from_occupancy_id")
    .notNull()
    .references(() => bedOccupancy.id),
  /** The occupancy the move opened (the bed the patient went to). */
  toOccupancyId: integer("to_occupancy_id")
    .notNull()
    .references(() => bedOccupancy.id),
  /** One of BED_TRANSFER_REASONS in @/lib/constants. */
  reason: text("reason").notNull(),
  /** Optional free-text detail, as entered. */
  note: text("note"),
  transferredBy: integer("transferred_by").references(() => appUser.id),
  transferredAt: ts("transferred_at").notNull(),
});

/**
 * A change of an admitted patient's treating consultant (migration 0014;
 * GAP-005, owner decision). `encounter.consultant_id` holds the treating
 * consultant, which the charts, the bed board and every list read; it moves to
 * `toConsultantId` in the same transaction as this row, and this row keeps the
 * history: who it was before, why (CONSULTANT_CHANGE_REASONS), an optional
 * note, who changed it and when. The encounter's department (the specialty the
 * patient was admitted under) does not change. Only ever inserted
 * (changeConsultant in src/app/actions/transfers.ts).
 */
export const consultantTransfer = pgTable("consultant_transfer", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  admissionId: integer("admission_id")
    .notNull()
    .references(() => admission.id),
  fromConsultantId: integer("from_consultant_id")
    .notNull()
    .references(() => consultant.id),
  toConsultantId: integer("to_consultant_id")
    .notNull()
    .references(() => consultant.id),
  /** One of CONSULTANT_CHANGE_REASONS in @/lib/constants. */
  reason: text("reason").notNull(),
  /** Optional free-text detail, as entered. */
  note: text("note"),
  changedBy: integer("changed_by").references(() => appUser.id),
  changedAt: ts("changed_at").notNull(),
});

export type Session = typeof session.$inferSelect;
export type AuditLog = typeof auditLog.$inferSelect;
export type SecurityEvent = typeof securityEvent.$inferSelect;
export type NoteAddendum = typeof noteAddendum.$inferSelect;
export type BillVoid = typeof billVoid.$inferSelect;
export type BillLineReversal = typeof billLineReversal.$inferSelect;
export type BedTransfer = typeof bedTransfer.$inferSelect;
export type ConsultantTransfer = typeof consultantTransfer.$inferSelect;

/**
 * One-time submission tokens (migration 0016; GAP-057). Every covered form
 * carries a fresh random token drawn on the server when it is rendered; the
 * action claims it here, inside the transaction that writes the record, so the
 * same rendered form sent twice (a double click, a resubmitted page, a replay
 * back to back or at the same moment) writes once (claimSubmission in
 * @/lib/submission). Only inserted, and purged after 30 days by the claims
 * themselves.
 */
export const formSubmission = pgTable("form_submission", {
  token: text("token").primaryKey(),
  /** The server action that claimed it. */
  action: text("action").notNull(),
  userId: integer("user_id")
    .notNull()
    .references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
});

export type FormSubmission = typeof formSubmission.$inferSelect;

/* ────────────────────────────────────────────────────────────────────────────
 * CONSENTS AND PATIENT HISTORY (migration 0017; owner approval of 31 Oct 2026)
 * Additive: ten new tables beside patient_consent (registration), which is
 * unchanged, as are patient.allergies and prescription. Statuses move forward
 * through *_event and *_revision rows; nothing is deleted. "Expired" is never
 * stored: it is worked out when read, from valid_until.
 *
 * Signatures are wet ink on the printed form (OD-3): these rows keep who signed
 * (patient or guardian), the witness, when, the staff login that attested
 * "signed in my presence" and the MRD reference of the paper original.
 * ──────────────────────────────────────────────────────────────────────────── */

/** Consent statuses stored for general and procedure consents. */
export const CONSENT_STORED_STATUSES = ["pending", "accepted", "declined", "revoked", "superseded"] as const;
export type ConsentStoredStatus = (typeof CONSENT_STORED_STATUSES)[number];

/**
 * General consent: consultation, examination, routine treatment and storage of
 * information. One live (pending or accepted) row per patient; re-consent marks
 * the old row superseded and the new row points back at it (`supersedesId`).
 */
export const generalConsent = pgTable("general_consent", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  createdBy: integer("created_by").notNull().references(() => appUser.id),
  signerType: text("signer_type", { enum: ["patient", "guardian"] }),
  signerName: text("signer_name"),
  guardianRelationship: text("guardian_relationship"),
  /** Why a guardian signed: minor, unconscious, lacks capacity. */
  guardianReason: text("guardian_reason"),
  /** The patient's recorded age when the consent was signed, and whether they were marked as lacking capacity (OD-20). */
  patientAgeAtSigning: integer("patient_age_at_signing"),
  lacksCapacity: boolean("lacks_capacity"),
  witnessName: text("witness_name"),
  witnessUserId: integer("witness_user_id").references(() => appUser.id),
  signedAt: ts("signed_at"),
  /** The staff login that confirmed "signed in my presence on the printed form". */
  attestedBy: integer("attested_by").references(() => appUser.id),
  /** MRD file reference of the wet-ink original. */
  paperFormRef: text("paper_form_ref"),
  consentVersion: text("consent_version").notNull(),
  /** The wording verbatim, as shown when the consent was created. */
  consentText: text("consent_text").notNull(),
  scope: jsonb("scope")
    .$type<{ consultation_examination: boolean; routine_treatment: boolean; information_storage: boolean }>()
    .notNull(),
  status: text("status", { enum: CONSENT_STORED_STATUSES }).notNull().default("pending"),
  validUntil: ts("valid_until"),
  decidedAt: ts("decided_at"),
  decidedBy: integer("decided_by").references(() => appUser.id),
  declineReason: text("decline_reason"),
  revokedAt: ts("revoked_at"),
  revokedBy: integer("revoked_by").references(() => appUser.id),
  revokeReason: text("revoke_reason"),
  revocationSignerName: text("revocation_signer_name"),
  supersedesId: integer("supersedes_id").references((): AnyPgColumn => generalConsent.id),
});

/**
 * Consent for one surgery case (OD-11), written by a doctor. A separate table,
 * so a general consent can never stand in for it. Its surgery belongs to the
 * same patient (composite foreign key in 0017). The clinical text is never
 * edited: a correction is a new consent.
 */
export const procedureConsent = pgTable("procedure_consent", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  createdBy: integer("created_by").notNull().references(() => appUser.id),
  signerType: text("signer_type", { enum: ["patient", "guardian"] }),
  signerName: text("signer_name"),
  guardianRelationship: text("guardian_relationship"),
  guardianReason: text("guardian_reason"),
  patientAgeAtSigning: integer("patient_age_at_signing"),
  lacksCapacity: boolean("lacks_capacity"),
  witnessName: text("witness_name"),
  witnessUserId: integer("witness_user_id").references(() => appUser.id),
  signedAt: ts("signed_at"),
  attestedBy: integer("attested_by").references(() => appUser.id),
  paperFormRef: text("paper_form_ref"),
  surgeryId: integer("surgery_id").notNull().references(() => surgery.id),
  /** surgery.procedure_name when the consent was written. */
  procedureName: text("procedure_name").notNull(),
  purpose: text("purpose").notNull(),
  benefits: text("benefits").notNull(),
  risks: text("risks").notNull(),
  alternatives: text("alternatives").notNull(),
  patientQuestions: text("patient_questions"),
  answersGiven: text("answers_given"),
  consentVersion: text("consent_version").notNull(),
  consentText: text("consent_text").notNull(),
  doctorUserId: integer("doctor_user_id").notNull().references(() => appUser.id),
  doctorSignedAt: ts("doctor_signed_at"),
  interpreterName: text("interpreter_name"),
  status: text("status", { enum: CONSENT_STORED_STATUSES }).notNull().default("pending"),
  validUntil: ts("valid_until"),
  decidedAt: ts("decided_at"),
  decidedBy: integer("decided_by").references(() => appUser.id),
  declineReason: text("decline_reason"),
  revokedAt: ts("revoked_at"),
  revokedBy: integer("revoked_by").references(() => appUser.id),
  revokeReason: text("revoke_reason"),
  revocationSignerName: text("revocation_signer_name"),
  supersedesId: integer("supersedes_id").references((): AnyPgColumn => procedureConsent.id),
});

/**
 * Every move of a general or procedure consent, every doctor's signature and
 * every print (OD-13), with who and when. Exactly one of the two consent ids is
 * set, the one `consentKind` names. Only ever inserted.
 */
export const consentEvent = pgTable("consent_event", {
  id: serial("id").primaryKey(),
  consentKind: text("consent_kind", { enum: ["general", "procedure"] }).notNull(),
  generalConsentId: integer("general_consent_id").references(() => generalConsent.id),
  procedureConsentId: integer("procedure_consent_id").references(() => procedureConsent.id),
  event: text("event", {
    enum: ["created", "signed", "accepted", "declined", "revoked", "superseded", "printed"],
  }).notNull(),
  fromStatus: text("from_status", { enum: CONSENT_STORED_STATUSES }),
  toStatus: text("to_status", { enum: CONSENT_STORED_STATUSES }).notNull(),
  reason: text("reason"),
  detail: jsonb("detail").$type<Record<string, unknown>>(),
  at: ts("at").notNull().defaultNow(),
  byUser: integer("by_user").notNull().references(() => appUser.id),
});

/** Jewellery and valuables declared by (or for) a patient, with a printable receipt. */
export const valuablesDeclaration = pgTable("valuables_declaration", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  admissionId: integer("admission_id").references(() => admission.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  createdBy: integer("created_by").notNull().references(() => appUser.id),
  /** staff_on_behalf: an unconscious or incapable patient; two witnesses then. */
  signerType: text("signer_type", { enum: ["patient", "guardian", "staff_on_behalf"] }).notNull(),
  signerName: text("signer_name").notNull(),
  guardianRelationship: text("guardian_relationship"),
  guardianReason: text("guardian_reason"),
  witnessName: text("witness_name"),
  witness2Name: text("witness2_name"),
  witnessUserId: integer("witness_user_id").references(() => appUser.id),
  signedAt: ts("signed_at").notNull(),
  attestedBy: integer("attested_by").notNull().references(() => appUser.id),
  paperFormRef: text("paper_form_ref"),
  acknowledgementVersion: text("acknowledgement_version").notNull(),
  acknowledgementText: text("acknowledgement_text").notNull(),
  status: text("status", { enum: ["recorded", "returned", "voided"] }).notNull().default("recorded"),
  voidedAt: ts("voided_at"),
  voidedBy: integer("voided_by").references(() => appUser.id),
  voidReason: text("void_reason"),
});

/** One declared item. Inserted with its declaration; only a return is recorded on it later. */
export const valuablesItem = pgTable("valuables_item", {
  id: serial("id").primaryKey(),
  declarationId: integer("declaration_id").notNull().references(() => valuablesDeclaration.id),
  itemType: text("item_type", { enum: ["jewellery", "watch", "phone", "cash", "card", "document", "other"] }).notNull(),
  /** As described; a cash amount is written here (no money arithmetic). */
  description: text("description").notNull(),
  quantity: integer("quantity").notNull(),
  disposition: text("disposition", { enum: ["retained_by_patient", "handed_to_relative", "hospital_custody"] }).notNull(),
  receiverName: text("receiver_name"),
  receiverRelationship: text("receiver_relationship"),
  receiverPhone: text("receiver_phone"),
  /** The login that took an item into the hospital's custody. */
  custodianUserId: integer("custodian_user_id").references(() => appUser.id),
  returnedAt: ts("returned_at"),
  returnedTo: text("returned_to"),
  returnedBy: integer("returned_by").references(() => appUser.id),
});

/** Who reported an allergy or medicine. An allergy may also be legacy_registration (a doctor's conversion of patient.allergies). */
export const HISTORY_SOURCES = ["patient", "guardian", "staff_observed"] as const;
export const VERIFICATION_STATES = ["unverified", "verified", "refuted"] as const;

/**
 * One allergy, who reported it and whether a doctor verified it. Unverified is
 * never shown as verified; a material edit resets verification. Never deleted:
 * a mistake is marked entered_in_error. One active row per substance key.
 */
export const patientAllergy = pgTable("patient_allergy", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  createdBy: integer("created_by").notNull().references(() => appUser.id),
  allergyType: text("allergy_type", { enum: ["drug", "food", "environmental", "other"] }).notNull(),
  substance: text("substance").notNull(),
  /** Lower-cased, whitespace-collapsed substance, for de-duplication and matching. */
  substanceKey: text("substance_key").notNull(),
  drugId: integer("drug_id").references(() => drug.id),
  reaction: text("reaction"),
  severity: text("severity", { enum: ["mild", "moderate", "severe", "life_threatening", "unknown"] })
    .notNull()
    .default("unknown"),
  onsetDate: date("onset_date", { mode: "string" }),
  status: text("status", { enum: ["active", "inactive", "entered_in_error"] }).notNull().default("active"),
  source: text("source", { enum: [...HISTORY_SOURCES, "legacy_registration"] }).notNull(),
  reportedByName: text("reported_by_name"),
  verification: text("verification", { enum: VERIFICATION_STATES }).notNull().default("unverified"),
  verifiedBy: integer("verified_by").references(() => appUser.id),
  verifiedAt: ts("verified_at"),
  doctorNotes: text("doctor_notes"),
  /** The exact patient.allergies text a legacy conversion was made from. */
  legacyTextSnapshot: text("legacy_text_snapshot"),
  updatedAt: ts("updated_at"),
  updatedBy: integer("updated_by").references(() => appUser.id),
});

/** The values of an allergy row before an edit, with why and who. Only ever inserted. */
export const patientAllergyRevision = pgTable("patient_allergy_revision", {
  id: serial("id").primaryKey(),
  allergyId: integer("allergy_id").notNull().references(() => patientAllergy.id),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  reason: text("reason").notNull(),
  at: ts("at").notNull().defaultNow(),
  byUser: integer("by_user").notNull().references(() => appUser.id),
});

/** Medicines the patient takes or took, apart from this hospital's prescriptions (OD-16). */
export const medicationHistory = pgTable("medication_history", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  createdBy: integer("created_by").notNull().references(() => appUser.id),
  drugName: text("drug_name").notNull(),
  drugId: integer("drug_id").references(() => drug.id),
  dose: text("dose"),
  frequency: text("frequency"),
  route: text("route", { enum: ["oral", "iv", "im", "sc", "inhaled", "topical", "other"] }),
  startDate: date("start_date", { mode: "string" }),
  endDate: date("end_date", { mode: "string" }),
  /** An outside prescriber, as entered. */
  prescriberText: text("prescriber_text"),
  status: text("status", { enum: ["current", "discontinued", "entered_in_error"] }).notNull().default("current"),
  discontinuedReason: text("discontinued_reason"),
  source: text("source", { enum: HISTORY_SOURCES }).notNull(),
  verification: text("verification", { enum: VERIFICATION_STATES }).notNull().default("unverified"),
  verifiedBy: integer("verified_by").references(() => appUser.id),
  verifiedAt: ts("verified_at"),
  updatedAt: ts("updated_at"),
  updatedBy: integer("updated_by").references(() => appUser.id),
});

/** The values of a medication history row before an edit. Only ever inserted. */
export const medicationHistoryRevision = pgTable("medication_history_revision", {
  id: serial("id").primaryKey(),
  medicationId: integer("medication_id").notNull().references(() => medicationHistory.id),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  reason: text("reason").notNull(),
  at: ts("at").notNull().defaultNow(),
  byUser: integer("by_user").notNull().references(() => appUser.id),
});

/**
 * How the patient agrees to receive reports (OD-6). The choice is recorded
 * only: nothing is sent. A message channel's contact is the one on file.
 */
export const reportDeliveryConsent = pgTable("report_delivery_consent", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  createdBy: integer("created_by").notNull().references(() => appUser.id),
  scope: text("scope", { enum: ["lab", "radiology", "all"] }).notNull(),
  method: text("method", {
    enum: ["collect_in_person", "registered_mobile_sms_link", "registered_email", "patient_portal"],
  }).notNull(),
  contactSnapshot: text("contact_snapshot"),
  status: text("status", { enum: ["active", "revoked"] }).notNull().default("active"),
  consentVersion: text("consent_version").notNull(),
  consentText: text("consent_text").notNull(),
  signerType: text("signer_type", { enum: ["patient", "guardian"] }).notNull(),
  signerName: text("signer_name").notNull(),
  guardianRelationship: text("guardian_relationship"),
  guardianReason: text("guardian_reason"),
  /** The patient's recorded age when it was signed, and whether they were marked as lacking capacity (OD-20). */
  patientAgeAtSigning: integer("patient_age_at_signing").notNull(),
  lacksCapacity: boolean("lacks_capacity").notNull(),
  signedAt: ts("signed_at").notNull(),
  attestedBy: integer("attested_by").notNull().references(() => appUser.id),
  revokedAt: ts("revoked_at"),
  revokedBy: integer("revoked_by").references(() => appUser.id),
  revokeReason: text("revoke_reason"),
});

/**
 * A doctor's calendar (migration 0022; hospital feedback step 2, owner
 * approval 17 Nov 2026): the NON-patient events of one consultant's day, a
 * meeting, a surgery block, leave, ward rounds. Patients are never booked
 * here; they come in person and join the OPD queue. Forward-only: an event is
 * cancelled with a reason (cancelled_at, cancelled_by, cancel_reason), never
 * deleted; its title, type, times, location and notes may be corrected by the
 * doctor who owns it or an administrator, each change audited. CHECKs (in SQL
 * only): the type is one of meeting, surgery_block, leave, rounds, other; it
 * ends after it starts; a cancellation names who, when and why.
 */
export const calendarEvent = pgTable("calendar_event", {
  id: serial("id").primaryKey(),
  /** The doctor whose calendar it is on. */
  consultantId: integer("consultant_id")
    .notNull()
    .references(() => consultant.id),
  title: text("title").notNull(),
  type: text("type", { enum: ["meeting", "surgery_block", "leave", "rounds", "other"] }).notNull(),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  allDay: boolean("all_day").notNull().default(false),
  location: text("location"),
  notes: text("notes"),
  createdBy: integer("created_by")
    .notNull()
    .references(() => appUser.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  cancelledAt: ts("cancelled_at"),
  cancelledBy: integer("cancelled_by").references(() => appUser.id),
  cancelReason: text("cancel_reason"),
});

export type CalendarEvent = typeof calendarEvent.$inferSelect;

export type GeneralConsent = typeof generalConsent.$inferSelect;
export type ProcedureConsent = typeof procedureConsent.$inferSelect;
export type ConsentEvent = typeof consentEvent.$inferSelect;
export type ValuablesDeclaration = typeof valuablesDeclaration.$inferSelect;
export type ValuablesItem = typeof valuablesItem.$inferSelect;
export type PatientAllergy = typeof patientAllergy.$inferSelect;
export type PatientAllergyRevision = typeof patientAllergyRevision.$inferSelect;
export type MedicationHistory = typeof medicationHistory.$inferSelect;
export type MedicationHistoryRevision = typeof medicationHistoryRevision.$inferSelect;
export type ReportDeliveryConsent = typeof reportDeliveryConsent.$inferSelect;

/* ── Discharge summary (migration 0023; hospital feedback step 3, owner approved 17 Nov 2026) ── */

/**
 * The discharge summary of one stay: one row per admission, written as a
 * draft by a doctor at any time during the stay, then signed (locked), then
 * printed. Draft -> signed -> printed, forward only (a CHECK holds the status
 * to those three). A draft is updated in place by its doctors (each save
 * audited); a signed summary never changes again: a correction is a
 * `discharge_summary_addendum`. `dischargePatient` refuses a stay whose
 * summary is not signed. `first_printed_*` record the first time the signed
 * summary's print page was opened by a role that prints it (one write).
 *
 * The fields are columns, not a template payload: the structure is the
 * schema, so a summary has no template version. `dischargeType` is one of
 * DISCHARGE_TYPE_CODES in @/lib/discharge; a death needs its date and time
 * and both causes, and any other type none of them (CHECK). Stays discharged
 * before 0023 keep their summary as a `clinical_note` (legacy) and have no row.
 */
export const dischargeSummary = pgTable("discharge_summary", {
  id: serial("id").primaryKey(),
  admissionId: integer("admission_id")
    .notNull()
    .unique()
    .references(() => admission.id),
  /** draft | signed | printed */
  status: text("status", { enum: ["draft", "signed", "printed"] }).notNull().default("draft"),
  finalDiagnosis: text("final_diagnosis"),
  treatmentGiven: text("treatment_given"),
  courseInHospital: text("course_in_hospital"),
  procedures: text("procedures"),
  conditionAtDischarge: text("condition_at_discharge"),
  investigationsSummary: text("investigations_summary"),
  advice: text("advice"),
  diet: text("diet"),
  /** "Return immediately if…" */
  redFlags: text("red_flags"),
  followUpDate: date("follow_up_date", { mode: "string" }),
  followUpConsultantId: integer("follow_up_consultant_id").references(() => consultant.id),
  /** normal | on_request | lama | referred | absconded | death; null until chosen on a draft. */
  dischargeType: text("discharge_type", {
    enum: ["normal", "on_request", "lama", "referred", "absconded", "death"],
  }),
  deathAt: ts("death_at"),
  deathImmediateCause: text("death_immediate_cause"),
  deathUnderlyingCause: text("death_underlying_cause"),
  signedBy: integer("signed_by").references(() => appUser.id),
  signedAt: ts("signed_at"),
  firstPrintedBy: integer("first_printed_by").references(() => appUser.id),
  firstPrintedAt: ts("first_printed_at"),
  createdBy: integer("created_by")
    .notNull()
    .references(() => appUser.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedBy: integer("updated_by")
    .notNull()
    .references(() => appUser.id),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * One take-home medicine on a discharge summary, shaped as a prescription
 * line (drug as printed, the drug-master item when the name is one, dose,
 * frequency and duration from the pad's lists, route or notes). Replaced as a
 * set when a draft is saved; never changed once the summary is signed.
 */
export const dischargeMedication = pgTable("discharge_medication", {
  id: serial("id").primaryKey(),
  dischargeSummaryId: integer("discharge_summary_id").notNull(),
  drugName: text("drug_name").notNull(),
  drugId: integer("drug_id").references(() => drug.id),
  dose: text("dose").notNull(),
  frequency: text("frequency").notNull(),
  duration: text("duration").notNull(),
  notes: text("notes"),
  sortOrder: integer("sort_order").notNull(),
}, (t) => [
  // Named here: drizzle-kit's own name for it is 65 characters, past the 63 Postgres keeps.
  foreignKey({
    name: "discharge_medication_summary_fk",
    columns: [t.dischargeSummaryId],
    foreignColumns: [dischargeSummary.id],
  }),
]);

/**
 * A signed correction to a signed discharge summary (the summary itself never
 * changes): its text, the reason (ADDENDUM_REASONS in @/lib/discharge), the
 * doctor's login and when. Only ever inserted, audited in its transaction.
 */
export const dischargeSummaryAddendum = pgTable("discharge_summary_addendum", {
  id: serial("id").primaryKey(),
  dischargeSummaryId: integer("discharge_summary_id").notNull(),
  text: text("text").notNull(),
  reason: text("reason").notNull(),
  authoredBy: integer("authored_by")
    .notNull()
    .references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
}, (t) => [
  // Named here: drizzle-kit's own name for it is 71 characters, past the 63 Postgres keeps.
  foreignKey({
    name: "discharge_summary_addendum_summary_fk",
    columns: [t.dischargeSummaryId],
    foreignColumns: [dischargeSummary.id],
  }),
]);

export type DischargeSummary = typeof dischargeSummary.$inferSelect;
export type DischargeMedication = typeof dischargeMedication.$inferSelect;
export type DischargeSummaryAddendum = typeof dischargeSummaryAddendum.$inferSelect;

/* ── Medicine requests and ward stock (migration 0024; hospital feedback step 4, owner decisions 18 Nov 2026) ── */

/**
 * A medicine request from the ward or Casualty to Pharmacy, raised for one
 * patient on a doctor's order (it replaces the nurse's slip the family took
 * to the counter). requested -> ready -> issued, or requested/ready ->
 * not_available (with the reason, which closes it: nothing is charged and the
 * nurse raises a new request if one is still needed). Forward only.
 *
 * `encounterId` is the visit the medicine is charged to: the inpatient stay's
 * encounter (`source` ward, `admissionId` set, `wardId` the ward the patient
 * was in when it was raised, null when not in a bed) or the casualty visit
 * (`source` casualty, no admission, no ward). The drug is a drug-master item
 * (its form and strength are the item's). No partial issue (owner, 18 Nov
 * 2026): Pharmacy issues exactly `qty` from one in-date batch, which writes a
 * `dispense` row (no prescription) and its Pharmacy bill line exactly as the
 * counter does, or marks the request not available. `dispenseId` is that
 * issue. CHECKs and indexes in SQL only (0024).
 */
export const medicineRequest = pgTable("medicine_request", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  admissionId: integer("admission_id").references(() => admission.id),
  wardId: integer("ward_id").references(() => ward.id),
  /** ward | casualty */
  source: text("source", { enum: ["ward", "casualty"] }).notNull(),
  drugId: integer("drug_id")
    .notNull()
    .references(() => drug.id),
  qty: integer("qty").notNull(),
  /** routine | urgent | stat */
  urgency: text("urgency", { enum: ["routine", "urgent", "stat"] }).notNull(),
  /** The doctor whose order this follows (a doctor raising it orders it). */
  orderingConsultantId: integer("ordering_consultant_id")
    .notNull()
    .references(() => consultant.id),
  notes: text("notes"),
  /** requested | ready | issued | not_available */
  status: text("status", { enum: ["requested", "ready", "issued", "not_available"] })
    .notNull()
    .default("requested"),
  requestedBy: integer("requested_by")
    .notNull()
    .references(() => appUser.id),
  requestedAt: ts("requested_at").notNull(),
  readyBy: integer("ready_by").references(() => appUser.id),
  readyAt: ts("ready_at"),
  issuedBy: integer("issued_by").references(() => appUser.id),
  issuedAt: ts("issued_at"),
  /** The pharmacy issue that billed it (set exactly when issued). */
  dispenseId: integer("dispense_id").references(() => dispense.id),
  notAvailableReason: text("not_available_reason"),
  notAvailableBy: integer("not_available_by").references(() => appUser.id),
  notAvailableAt: ts("not_available_at"),
});

/**
 * The set stock a ward keeps of a common item: one row per ward and drug,
 * set up by Pharmacy or the administrator with its minimum level. The level
 * rises when a top-up indent for that ward and drug is issued and falls when a
 * nurse gives a dose to a patient from it (`ward_stock_use`, charged to the
 * patient). Below `minLevel` the ward raises a top-up indent. CHECKs in SQL
 * only (0024): both figures are never negative.
 */
export const wardStock = pgTable(
  "ward_stock",
  {
    id: serial("id").primaryKey(),
    wardId: integer("ward_id")
      .notNull()
      .references(() => ward.id),
    drugId: integer("drug_id")
      .notNull()
      .references(() => drug.id),
    qtyOnHand: integer("qty_on_hand").notNull().default(0),
    minLevel: integer("min_level").notNull().default(0),
    updatedBy: integer("updated_by").references(() => appUser.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("ward_stock_ward_drug_unique").on(t.wardId, t.drugId)]
);

/**
 * A dose given to a patient from the ward's stock (owner decision 1, 18 Nov
 * 2026: charged to the patient). Written with the ward stock decrement and a
 * Pharmacy bill line at the drug's unit rate, in one transaction, exactly as a
 * pharmacy issue is billed (`billLineId`, and a `bill_posting` of kind
 * 'ward_stock_use'). Only ever inserted. CHECKs and indexes in SQL only (0024).
 */
export const wardStockUse = pgTable("ward_stock_use", {
  id: serial("id").primaryKey(),
  wardId: integer("ward_id")
    .notNull()
    .references(() => ward.id),
  drugId: integer("drug_id")
    .notNull()
    .references(() => drug.id),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  admissionId: integer("admission_id")
    .notNull()
    .references(() => admission.id),
  qty: integer("qty").notNull(),
  rate: integer("rate").notNull(),
  amount: integer("amount").notNull(),
  givenBy: integer("given_by")
    .notNull()
    .references(() => appUser.id),
  givenAt: ts("given_at").notNull(),
  billLineId: integer("bill_line_id")
    .notNull()
    .references(() => billLine.id),
});

export type MedicineRequest = typeof medicineRequest.$inferSelect;
export type WardStock = typeof wardStock.$inferSelect;
export type WardStockUse = typeof wardStockUse.$inferSelect;

/* ────────────────────────────────────────────────────────────────────────────
 * ADMINISTRATION FOUNDATION (hospital feedback step 5a, owner approval
 * 18 Nov 2026; migration 0025). Departments, staff records with their
 * reporting lines, and the administrator's grants of the administration
 * modules. Assets, leave, requests and payroll (later releases) refer to
 * `department` and `staff`; this release creates only these three tables.
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * A department of the hospital (Administration, Nursing, Pharmacy, OT,
 * Housekeeping, Accounts), kept in Masters. Not the clinical specialty a
 * consultant belongs to: this is where staff work. Never deleted: an inactive
 * department is no longer offered for new staff, and keeps its history.
 */
export const department = pgTable("department", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
  /**
   * The Head of Department and an optional deputy, named by the administrator
   * (owner, 29 Nov 2026; 0033). Staff records of this department; the deputy
   * acts for the head (raises department requests). Never the same record
   * (a CHECK). Null until named.
   */
  headStaffId: integer("head_staff_id").references((): AnyPgColumn => staff.id),
  deputyStaffId: integer("deputy_staff_id").references((): AnyPgColumn => staff.id),
});

/** A staff record's status: working here, or left (with the date). */
export const STAFF_STATUSES = ["active", "left"] as const;

/**
 * One record per employee, with or without a login. `reportsTo` is another
 * staff record (the reporting manager), never the record itself (a CHECK) and
 * never a loop (checked by saveStaff under a lock: SQL cannot see a chain).
 * `userId` links the record to the person's login when they have one, at most
 * one staff record per login (UNIQUE; several records may have none). A staff
 * member who has left keeps the record and its history, and drops off the
 * pickers. Never deleted. CHECKs and indexes in SQL only (0025).
 */
export const staff = pgTable("staff", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  employeeNo: text("employee_no").notNull().unique(),
  departmentId: integer("department_id")
    .notNull()
    .references(() => department.id),
  designation: text("designation").notNull(),
  joiningDate: date("joining_date", { mode: "string" }).notNull(),
  phone: text("phone"),
  status: text("status", { enum: STAFF_STATUSES }).notNull().default("active"),
  leftOn: date("left_on", { mode: "string" }),
  reportsTo: integer("reports_to").references((): AnyPgColumn => staff.id),
  userId: integer("user_id")
    .unique()
    .references(() => appUser.id),
  createdBy: integer("created_by").references(() => appUser.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  /**
   * Approval requests (step 5e, 0028): the most, in whole rupees, this
   * manager may finally approve. Null: no authority to finalise (an approval
   * passes the request up). Set by the administrator only (audited); at
   * least ₹1 when set (a CHECK in SQL).
   */
  approvalLimit: integer("approval_limit"),
});

/** The administration modules the administrator grants (step 5 note, section 0). */
export const ADMIN_MODULES = [
  "assets",
  "inventory_overview",
  "payroll",
  "leave",
  "requests",
  // 0033 (owner, 29 Nov 2026): equipment maintenance, and every department request.
  "maintenance",
  "department_requests",
] as const;

/**
 * The administrator's grant of one administration module to one login. The
 * administrator has every module without a row. One active grant per login
 * and module (a partial UNIQUE index in SQL); a revoked grant is kept, with
 * who revoked it and when, and a later grant is a new row. `granteeRole` is
 * the login's role when it was granted: the SQL CHECK
 * module_access_grant_payroll_check refuses a payroll grant to a clinical
 * role on it (a CHECK cannot read app_user), and hasModule (@/lib/modules)
 * refuses payroll to a clinical role whatever the rows say, in case the role
 * changed after the grant. CHECKs and indexes in SQL only (0025).
 */
export const moduleAccessGrant = pgTable("module_access_grant", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => appUser.id),
  module: text("module", { enum: ADMIN_MODULES }).notNull(),
  granteeRole: text("grantee_role").notNull(),
  grantedBy: integer("granted_by")
    .notNull()
    .references(() => appUser.id),
  grantedAt: ts("granted_at").notNull(),
  revokedBy: integer("revoked_by").references(() => appUser.id),
  revokedAt: ts("revoked_at"),
});

export type Department = typeof department.$inferSelect;
export type Staff = typeof staff.$inferSelect;
export type ModuleAccessGrant = typeof moduleAccessGrant.$inferSelect;

/* ────────────────────────────────────────────────────────────────────────────
 * ASSETS (hospital feedback step 5b, owner approval 18 Nov 2026; step 5
 * design note section 1; migration 0026). Equipment and asset records, each
 * condition change, and transfers between departments (requested, approved
 * or rejected, received). Nothing here is deleted: an asset is disposed with
 * a reason and keeps its record and history. CHECKs and indexes in SQL only.
 * ──────────────────────────────────────────────────────────────────────────── */

/** An asset's category (design note section 1). */
export const ASSET_CATEGORIES = ["medical_equipment", "it", "furniture", "vehicle", "other"] as const;
/** An asset's physical condition; each change is kept in asset_condition_change. */
export const ASSET_CONDITIONS = ["good", "needs_repair", "under_repair", "condemned"] as const;
/**
 * Where an asset stands: in use, in store, transferred (an approved transfer
 * is on its way to the receiving department) or disposed (final, with a
 * reason). Transferred is set and cleared by the transfer steps only.
 */
export const ASSET_STATUSES = ["in_use", "in_store", "transferred", "disposed"] as const;
/** A transfer's steps. Requested and approved are open; rejected and received are closed. */
export const ASSET_TRANSFER_STATUSES = ["requested", "approved", "rejected", "received"] as const;

/**
 * One asset. `assetTag` is unique and stored upper case (RFH-EQ-0001).
 * `cost` is whole rupees. `departmentId` is where it is now: changed by an
 * edit (a correction, audited) or by a received transfer. Disposal sets
 * status disposed with who, when and why (all three together, a CHECK);
 * a disposed asset is never edited, transferred or deleted.
 */
export const asset = pgTable("asset", {
  id: serial("id").primaryKey(),
  assetTag: text("asset_tag").notNull().unique(),
  name: text("name").notNull(),
  category: text("category", { enum: ASSET_CATEGORIES }).notNull(),
  serialNo: text("serial_no"),
  departmentId: integer("department_id")
    .notNull()
    .references(() => department.id),
  location: text("location"),
  purchaseDate: date("purchase_date", { mode: "string" }),
  cost: integer("cost"),
  vendor: text("vendor"),
  warrantyEnd: date("warranty_end", { mode: "string" }),
  amcEnd: date("amc_end", { mode: "string" }),
  condition: text("condition", { enum: ASSET_CONDITIONS }).notNull().default("good"),
  status: text("status", { enum: ASSET_STATUSES }).notNull().default("in_use"),
  disposedBy: integer("disposed_by").references(() => appUser.id),
  disposedAt: ts("disposed_at"),
  disposalReason: text("disposal_reason"),
  createdBy: integer("created_by").references(() => appUser.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** One change of an asset's condition, with who recorded it, when and an optional note. Only ever inserted. */
export const assetConditionChange = pgTable("asset_condition_change", {
  id: serial("id").primaryKey(),
  assetId: integer("asset_id")
    .notNull()
    .references(() => asset.id),
  fromCondition: text("from_condition", { enum: ASSET_CONDITIONS }).notNull(),
  toCondition: text("to_condition", { enum: ASSET_CONDITIONS }).notNull(),
  note: text("note"),
  changedBy: integer("changed_by")
    .notNull()
    .references(() => appUser.id),
  changedAt: ts("changed_at").notNull(),
});

/**
 * A transfer of one asset from its department to another: requested (with a
 * reason), then approved or rejected (with a comment; a rejection must give
 * one), then received by the receiving department, which moves the asset.
 * One open transfer (requested or approved) per asset: a partial UNIQUE index.
 */
export const assetTransfer = pgTable("asset_transfer", {
  id: serial("id").primaryKey(),
  assetId: integer("asset_id")
    .notNull()
    .references(() => asset.id),
  fromDepartmentId: integer("from_department_id")
    .notNull()
    .references(() => department.id),
  toDepartmentId: integer("to_department_id")
    .notNull()
    .references(() => department.id),
  reason: text("reason").notNull(),
  status: text("status", { enum: ASSET_TRANSFER_STATUSES }).notNull().default("requested"),
  requestedBy: integer("requested_by")
    .notNull()
    .references(() => appUser.id),
  requestedAt: ts("requested_at").notNull(),
  decidedBy: integer("decided_by").references(() => appUser.id),
  decidedAt: ts("decided_at"),
  decisionComment: text("decision_comment"),
  receivedBy: integer("received_by").references(() => appUser.id),
  receivedAt: ts("received_at"),
});

export type Asset = typeof asset.$inferSelect;
export type AssetConditionChange = typeof assetConditionChange.$inferSelect;
export type AssetTransfer = typeof assetTransfer.$inferSelect;

/* ────────────────────────────────────────────────────────────────────────────
 * LEAVE MANAGEMENT (hospital feedback step 5d, owner approval 18 Nov 2026;
 * step 5 design note section 4; migration 0027). Leave types (Masters), each
 * staff member's balance per type per calendar year, and leave requests
 * (applied, then approved or rejected, or cancelled). Nothing here is
 * deleted: a request is rejected or cancelled with a reason and keeps its
 * record. Days are calendar days, inclusive; a half day is 0.5. CHECKs and
 * indexes in SQL only.
 * ──────────────────────────────────────────────────────────────────────────── */

/** A leave request's states. Pending is open; approved may still be cancelled before it starts. */
export const LEAVE_REQUEST_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;

/**
 * A kind of leave (Casual, Sick, Earned, Leave without pay), kept in Masters.
 * `tracksBalance` false (Leave without pay) has no entitlement and no
 * balance; otherwise `annualEntitlement` is the days a year a new balance
 * opens with (in half-day steps). Never deleted: an inactive type is not
 * offered for new applications.
 */
export const leaveType = pgTable("leave_type", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  tracksBalance: boolean("tracks_balance").notNull().default(true),
  annualEntitlement: numeric("annual_entitlement", { precision: 4, scale: 1, mode: "number" }),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * One staff member's balance of one leave type for one calendar year: the
 * days `allotted` (set or adjusted by the administrator or a Leave-granted
 * login, audited with a reason) and the days `used` (approved leave; raised
 * by an approval and lowered by a cancellation, under this row's lock). What
 * is left is allotted minus used, never below nought (a CHECK).
 */
export const leaveBalance = pgTable(
  "leave_balance",
  {
    id: serial("id").primaryKey(),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id),
    leaveTypeId: integer("leave_type_id")
      .notNull()
      .references(() => leaveType.id),
    year: integer("year").notNull(),
    allotted: numeric("allotted", { precision: 4, scale: 1, mode: "number" }).notNull(),
    used: numeric("used", { precision: 4, scale: 1, mode: "number" }).notNull().default(0),
    updatedBy: integer("updated_by").references(() => appUser.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("leave_balance_staff_type_year_unique").on(t.staffId, t.leaveTypeId, t.year)]
);

/**
 * A leave request of one staff member: a type, from and to dates (within one
 * calendar year), a half day (a single day only) and a reason. `days` is the
 * calendar days from and to inclusive, or 0.5 for a half day (a CHECK).
 * Applied by the staff member's own login, or on their behalf by the
 * administrator or a Leave-granted login (`appliedBy`). Decided (approved or
 * rejected, with a comment; a rejection must give one) by the reporting
 * manager's login or, failing one, the administrator; never by the staff
 * member. Cancelled with a reason while pending, or once approved before it
 * starts. A doctor's approved leave is also a Leave event on their Calendar
 * (`calendarEventId`, written and cancelled in the same transaction).
 */
export const leaveRequest = pgTable("leave_request", {
  id: serial("id").primaryKey(),
  staffId: integer("staff_id")
    .notNull()
    .references(() => staff.id),
  leaveTypeId: integer("leave_type_id")
    .notNull()
    .references(() => leaveType.id),
  fromDate: date("from_date", { mode: "string" }).notNull(),
  toDate: date("to_date", { mode: "string" }).notNull(),
  halfDay: boolean("half_day").notNull().default(false),
  days: numeric("days", { precision: 4, scale: 1, mode: "number" }).notNull(),
  reason: text("reason").notNull(),
  /** Applied for dates already begun (from date before the day it was applied). */
  retrospective: boolean("retrospective").notNull().default(false),
  status: text("status", { enum: LEAVE_REQUEST_STATUSES }).notNull().default("pending"),
  appliedBy: integer("applied_by")
    .notNull()
    .references(() => appUser.id),
  appliedAt: ts("applied_at").notNull(),
  decidedBy: integer("decided_by").references(() => appUser.id),
  decidedAt: ts("decided_at"),
  decisionComment: text("decision_comment"),
  cancelledBy: integer("cancelled_by").references(() => appUser.id),
  cancelledAt: ts("cancelled_at"),
  cancelReason: text("cancel_reason"),
  calendarEventId: integer("calendar_event_id").references(() => calendarEvent.id),
});

export type LeaveType = typeof leaveType.$inferSelect;
export type LeaveBalance = typeof leaveBalance.$inferSelect;
export type LeaveRequest = typeof leaveRequest.$inferSelect;

/* ────────────────────────────────────────────────────────────────────────────
 * APPROVAL REQUESTS (hospital feedback step 5e, owner approval 18 Nov 2026;
 * step 5 design note section 5; migration 0028). A staff member's request
 * (a purchase, an asset transfer or anything else) goes up the reporting
 * line: each manager approves (it moves to the next manager up), rejects or
 * returns it for changes. It is finally approved by the administrator, or by
 * a manager whose approval limit (staff.approval_limit) covers its amount.
 * Every step is kept in approval_request_step. Nothing here is deleted.
 * CHECKs and indexes in SQL only.
 * ──────────────────────────────────────────────────────────────────────────── */

/** A request's type. Leave stays in leave management (0027). */
export const APPROVAL_REQUEST_TYPES = ["purchase", "asset_transfer", "other"] as const;
/**
 * A request's states. Pending (with a manager, or with the administrator)
 * and returned (with the raiser, for changes) are open; approved, rejected
 * and withdrawn are closed.
 */
export const APPROVAL_REQUEST_STATUSES = ["pending", "returned", "approved", "rejected", "withdrawn"] as const;
/** What one step of a request did. */
export const APPROVAL_STEP_ACTIONS = ["raised", "resubmitted", "approved", "rejected", "returned", "withdrawn"] as const;
/** In what capacity the step's login acted: the raiser, a manager in the line, or the administrator. */
export const APPROVAL_STEP_ROLES = ["raiser", "manager", "admin"] as const;

/**
 * One request. Raised by a login with an active staff record
 * (`raisedByStaffId`, `raisedBy`). A purchase has an estimated `amount`
 * (whole rupees, at least 1); an other request may have one; an asset
 * transfer has none, and names the asset, the department it is in
 * (`fromDepartmentId`) and the one it goes to. While pending,
 * `currentStaffId` and `currentApproverId` are the manager (staff record and
 * login) whose decision it waits for, or both null when it waits for the
 * administrator; `level` counts the approvals since it was last submitted
 * (the raiser may withdraw it only before the first). A final decision
 * (approved or rejected) or a withdrawal sets `closedBy`, `closedAt` and
 * `closingComment` (a rejection must give one). An approved asset transfer
 * opens the 5b transfer, already approved, in the same transaction
 * (`assetTransferId`).
 */
export const approvalRequest = pgTable("approval_request", {
  id: serial("id").primaryKey(),
  type: text("type", { enum: APPROVAL_REQUEST_TYPES }).notNull(),
  title: text("title").notNull(),
  details: text("details").notNull(),
  amount: integer("amount"),
  assetId: integer("asset_id").references(() => asset.id),
  fromDepartmentId: integer("from_department_id").references(() => department.id),
  toDepartmentId: integer("to_department_id").references(() => department.id),
  raisedByStaffId: integer("raised_by_staff_id")
    .notNull()
    .references(() => staff.id),
  raisedBy: integer("raised_by")
    .notNull()
    .references(() => appUser.id),
  raisedAt: ts("raised_at").notNull(),
  submittedAt: ts("submitted_at").notNull(),
  status: text("status", { enum: APPROVAL_REQUEST_STATUSES }).notNull().default("pending"),
  currentStaffId: integer("current_staff_id").references(() => staff.id),
  currentApproverId: integer("current_approver_id").references(() => appUser.id),
  level: integer("level").notNull().default(0),
  closedBy: integer("closed_by").references(() => appUser.id),
  closedAt: ts("closed_at"),
  closingComment: text("closing_comment"),
  assetTransferId: integer("asset_transfer_id").references(() => assetTransfer.id),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * One step of a request, only ever inserted: raised, resubmitted, approved
 * (`final` when that approval closed it), rejected, returned or withdrawn,
 * by whom (`actedBy`; as the raiser, a manager in the line with their staff
 * record, or the administrator), when, with the comment (required to reject
 * or return). A step that sent the request on names where it went
 * (`routedTo`: a manager, `nextStaffId` and `nextApproverId`, or the
 * administrator) and, in `routingNote`, any manager skipped on the way.
 */
export const approvalRequestStep = pgTable("approval_request_step", {
  id: serial("id").primaryKey(),
  requestId: integer("request_id")
    .notNull()
    .references(() => approvalRequest.id),
  action: text("action", { enum: APPROVAL_STEP_ACTIONS }).notNull(),
  actedBy: integer("acted_by")
    .notNull()
    .references(() => appUser.id),
  actedAs: text("acted_as", { enum: APPROVAL_STEP_ROLES }).notNull(),
  actorStaffId: integer("actor_staff_id").references(() => staff.id),
  actedAt: ts("acted_at").notNull(),
  comment: text("comment"),
  final: boolean("final").notNull().default(false),
  routedTo: text("routed_to", { enum: ["manager", "admin"] }),
  nextStaffId: integer("next_staff_id").references(() => staff.id),
  nextApproverId: integer("next_approver_id").references(() => appUser.id),
  routingNote: text("routing_note"),
});

export type ApprovalRequest = typeof approvalRequest.$inferSelect;
export type ApprovalRequestStep = typeof approvalRequestStep.$inferSelect;

/* ────────────────────────────────────────────────────────────────────────────
 * PAYROLL (hospital feedback step 5f, owner approval 18 Nov 2026; step 5
 * design note section 3; migration 0029). Each staff member's salary
 * structure (a raise is a new row from its effective date, so the old one is
 * history), the monthly salary register (generated once per month, a line
 * per staff member working in it with the structure's figures copied onto
 * it, adjusted, then finalised, which locks it) and each line's adjustments.
 * Deductions are amounts Accounts enters: nothing here calculates PF, ESI,
 * professional tax or TDS. All amounts are whole rupees. The administrator
 * and logins granted Payroll only (never a clinical role). CHECKs and
 * indexes in SQL only.
 * ──────────────────────────────────────────────────────────────────────────── */

/** A month of the register: a draft (generated, adjustable, may be regenerated without adjustments) or finalised (locked). */
export const PAYROLL_MONTH_STATUSES = ["draft", "finalised"] as const;
/** What an adjustment to a line does: arrears and a bonus add to the pay, an extra deduction takes from it. */
export const PAYROLL_ADJUSTMENT_KINDS = ["arrears", "bonus", "extra_deduction"] as const;

/**
 * One salary structure of one staff member, in force from `effectiveFrom`
 * until the next one's (one per staff member and date, UNIQUE). Earnings:
 * basic, HRA, conveyance and other allowance; fixed deductions: PF, ESI,
 * professional tax, TDS and other, as entered by Accounts. Each at least 0
 * (a CHECK), and the earnings together at least ₹1. Corrected in place
 * (`updatedBy`, `updatedAt`, audited) only until a finalised month has paid
 * from it; after that a change is a new structure from a later date.
 */
export const salaryStructure = pgTable(
  "salary_structure",
  {
    id: serial("id").primaryKey(),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    basic: integer("basic").notNull().default(0),
    hra: integer("hra").notNull().default(0),
    conveyance: integer("conveyance").notNull().default(0),
    otherAllowance: integer("other_allowance").notNull().default(0),
    pf: integer("pf").notNull().default(0),
    esi: integer("esi").notNull().default(0),
    professionalTax: integer("professional_tax").notNull().default(0),
    tds: integer("tds").notNull().default(0),
    otherDeduction: integer("other_deduction").notNull().default(0),
    note: text("note"),
    createdBy: integer("created_by")
      .notNull()
      .references(() => appUser.id),
    createdAt: ts("created_at").notNull(),
    updatedBy: integer("updated_by").references(() => appUser.id),
    updatedAt: ts("updated_at"),
  },
  (t) => [unique("salary_structure_staff_effective_unique").on(t.staffId, t.effectiveFrom)]
);

/**
 * One month of the salary register (`month` is its first day; one row per
 * month, UNIQUE, so a month is generated once). Generated as a draft;
 * finalised once (`finalisedBy`, `finalisedAt`), after which nothing on it
 * changes: a correction is an adjustment in a later month.
 */
export const payrollMonth = pgTable("payroll_month", {
  id: serial("id").primaryKey(),
  month: date("month", { mode: "string" }).notNull().unique(),
  daysInMonth: integer("days_in_month").notNull(),
  status: text("status", { enum: PAYROLL_MONTH_STATUSES }).notNull().default("draft"),
  generatedBy: integer("generated_by")
    .notNull()
    .references(() => appUser.id),
  generatedAt: ts("generated_at").notNull(),
  finalisedBy: integer("finalised_by").references(() => appUser.id),
  finalisedAt: ts("finalised_at"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/**
 * One staff member's line in one month (UNIQUE per month and staff member).
 * The person (name, employee number, department, designation) and the
 * structure's figures are copied onto the line when the month is generated,
 * so a later edit to either never changes a generated month. `structureId`
 * null: no structure was in force ("structure not set"), every amount is
 * nought and nothing is paid.
 *
 * Days: `daysPayable` is the days in the month, less the days before joining
 * or after leaving (`daysNotEmployed`) and the approved leave without pay
 * that falls in the month on days employed (`lwpDays`, half days as 0.5).
 * The earnings are paid pro rata (`earned*`, `grossEarned`); the fixed
 * deductions are not. `additions` (arrears and bonus) and `extraDeductions`
 * are the sums of the line's adjustments. `netPay` is never below nought:
 * what the deductions could not take from the pay is `unrecovered` (shown,
 * for Accounts to recover in a later month).
 */
export const payrollLine = pgTable(
  "payroll_line",
  {
    id: serial("id").primaryKey(),
    payrollMonthId: integer("payroll_month_id")
      .notNull()
      .references(() => payrollMonth.id),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id),
    structureId: integer("structure_id").references(() => salaryStructure.id),
    employeeNo: text("employee_no").notNull(),
    staffName: text("staff_name").notNull(),
    departmentName: text("department_name").notNull(),
    designation: text("designation").notNull(),
    daysInMonth: integer("days_in_month").notNull(),
    daysNotEmployed: integer("days_not_employed").notNull().default(0),
    lwpDays: numeric("lwp_days", { precision: 4, scale: 1, mode: "number" }).notNull().default(0),
    daysPayable: numeric("days_payable", { precision: 4, scale: 1, mode: "number" }).notNull(),
    basic: integer("basic").notNull().default(0),
    hra: integer("hra").notNull().default(0),
    conveyance: integer("conveyance").notNull().default(0),
    otherAllowance: integer("other_allowance").notNull().default(0),
    earnedBasic: integer("earned_basic").notNull().default(0),
    earnedHra: integer("earned_hra").notNull().default(0),
    earnedConveyance: integer("earned_conveyance").notNull().default(0),
    earnedOtherAllowance: integer("earned_other_allowance").notNull().default(0),
    grossEarned: integer("gross_earned").notNull().default(0),
    pf: integer("pf").notNull().default(0),
    esi: integer("esi").notNull().default(0),
    professionalTax: integer("professional_tax").notNull().default(0),
    tds: integer("tds").notNull().default(0),
    otherDeduction: integer("other_deduction").notNull().default(0),
    deductionsTotal: integer("deductions_total").notNull().default(0),
    additions: integer("additions").notNull().default(0),
    extraDeductions: integer("extra_deductions").notNull().default(0),
    netPay: integer("net_pay").notNull().default(0),
    unrecovered: integer("unrecovered").notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("payroll_line_month_staff_unique").on(t.payrollMonthId, t.staffId)]
);

/**
 * An adjustment to one line of a draft month, only ever inserted: arrears,
 * a bonus or an extra deduction, an amount of at least ₹1 and a reason. The
 * line's totals and net pay are recomputed in the same transaction.
 */
export const payrollAdjustment = pgTable("payroll_adjustment", {
  id: serial("id").primaryKey(),
  payrollLineId: integer("payroll_line_id")
    .notNull()
    .references(() => payrollLine.id),
  kind: text("kind", { enum: PAYROLL_ADJUSTMENT_KINDS }).notNull(),
  amount: integer("amount").notNull(),
  reason: text("reason").notNull(),
  createdBy: integer("created_by")
    .notNull()
    .references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
});

export type SalaryStructure = typeof salaryStructure.$inferSelect;
export type PayrollMonth = typeof payrollMonth.$inferSelect;
export type PayrollLine = typeof payrollLine.$inferSelect;
export type PayrollAdjustment = typeof payrollAdjustment.$inferSelect;

/* ────────────────────────────────────────────────────────────────────────────
 * PAYMENTS (billing: payments, receipts, refunds and discounts; owner approval
 * 24 Nov 2026; migration 0030). Money received against a visit (a receipt:
 * a Deposit before the final bill, a Payment against it), money paid back (a
 * refund, never more than the visit's credit), discounts on the patient's
 * share (a negative `bill_line` in category Discount with its `bill_discount`
 * row; one above the approval limit waits as a `discount_request` until the
 * administrator approves it) and the counter that numbers receipts and refund
 * vouchers (RCP-2026-000123, RFD-2026-000007; never reused). Receipts,
 * refunds and discounts are never edited or deleted: a receipt entered in
 * error is cancelled with a reason and stays on record. Whole rupees. CHECKs
 * and indexes in SQL only.
 * ──────────────────────────────────────────────────────────────────────────── */

/** What a receipt is for: a Deposit while the visit is open, a Payment against its final bill. */
export const RECEIPT_KINDS = ["deposit", "payment"] as const;
/** How money was received or paid back. Every mode but cash carries a reference (card slip, UPI id, UTR). */
export const PAYMENT_MODES = ["cash", "card", "upi", "bank_transfer"] as const;
/** Why a discount is given (owner's list). */
export const DISCOUNT_REASONS = ["Staff", "Senior citizen", "Hardship", "Management approved", "Other"] as const;
/**
 * A discount above the approval limit: pending (waits for the administrator),
 * approved (billing may apply it), rejected (with the administrator's
 * reason), withdrawn (by billing) or applied (its bill_discount row written).
 */
export const DISCOUNT_REQUEST_STATUSES = ["pending", "approved", "rejected", "withdrawn", "applied"] as const;
/** The numbered series: receipts and refund vouchers. */
export const DOCUMENT_SERIES = ["RCP", "RFD"] as const;

/**
 * The last number given in each series and year (IST). Taken with one
 * INSERT ... ON CONFLICT DO UPDATE ... RETURNING inside the transaction that
 * writes the receipt or refund, which holds this row's lock until it commits,
 * so two receipts never get the same number and a rolled-back one gives its
 * number back to the next.
 */
export const documentCounter = pgTable(
  "document_counter",
  {
    id: serial("id").primaryKey(),
    series: text("series", { enum: DOCUMENT_SERIES }).notNull(),
    year: integer("year").notNull(),
    lastNo: integer("last_no").notNull(),
  },
  (t) => [unique("document_counter_series_year_unique").on(t.series, t.year)]
);

/**
 * Money received against a visit. `receiptNo` is RCP-<year>-<6 digits>. A
 * receipt is never edited or deleted: one entered in error is cancelled
 * (`cancelledBy`, `cancelledAt` and `cancelReason`, all set together) and its
 * amount no longer counts.
 */
export const receipt = pgTable("receipt", {
  id: serial("id").primaryKey(),
  receiptNo: text("receipt_no").notNull().unique(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  kind: text("kind", { enum: RECEIPT_KINDS }).notNull(),
  mode: text("mode", { enum: PAYMENT_MODES }).notNull(),
  /** Card slip, UPI id or UTR number; required for every mode but cash. */
  reference: text("reference"),
  amount: integer("amount").notNull(),
  /** Who paid, when not the patient (an attendant), as told at the counter. */
  paidBy: text("paid_by"),
  receivedBy: integer("received_by")
    .notNull()
    .references(() => appUser.id),
  receivedAt: ts("received_at").notNull(),
  cancelledBy: integer("cancelled_by").references(() => appUser.id),
  cancelledAt: ts("cancelled_at"),
  cancelReason: text("cancel_reason"),
});

/** Money paid back to the patient from the visit's credit. `refundNo` is RFD-<year>-<6 digits>. Only ever inserted. */
export const refund = pgTable("refund", {
  id: serial("id").primaryKey(),
  refundNo: text("refund_no").notNull().unique(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  mode: text("mode", { enum: PAYMENT_MODES }).notNull(),
  reference: text("reference"),
  amount: integer("amount").notNull(),
  reason: text("reason").notNull(),
  refundedBy: integer("refunded_by")
    .notNull()
    .references(() => appUser.id),
  refundedAt: ts("refunded_at").notNull(),
});

/**
 * A discount above the approval limit (more than ₹5,000, or more than 20% of
 * the patient's share), raised by billing. Nothing is on the bill until the
 * administrator approves it and billing applies it (the `bill_discount` row
 * then names this request). The status moves pending to approved, rejected
 * or withdrawn, and approved to applied or withdrawn; each move is guarded
 * on the status it leaves.
 */
export const discountRequest = pgTable("discount_request", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  amount: integer("amount").notNull(),
  /** The percentage of the patient share asked for, when it was asked as one. */
  percent: integer("percent"),
  reason: text("reason", { enum: DISCOUNT_REASONS }).notNull(),
  note: text("note"),
  status: text("status", { enum: DISCOUNT_REQUEST_STATUSES }).notNull().default("pending"),
  requestedBy: integer("requested_by")
    .notNull()
    .references(() => appUser.id),
  requestedAt: ts("requested_at").notNull(),
  /** The administrator who approved or rejected it, or the billing user who withdrew it. */
  decidedBy: integer("decided_by").references(() => appUser.id),
  decidedAt: ts("decided_at"),
  /** Why it was rejected (required), or a remark on an approval or withdrawal. */
  decisionNote: text("decision_note"),
});

/**
 * A discount on the bill: the negative `bill_line` in category Discount
 * (`billLineId`, patient share only) and why, how much, the percentage if it
 * was given as one, who gave it and, above the approval limit, the approved
 * request. A side table, like `bill_line_reversal`, so `bill_line` keeps its
 * shape. Only ever inserted.
 */
export const billDiscount = pgTable("bill_discount", {
  id: serial("id").primaryKey(),
  encounterId: integer("encounter_id")
    .notNull()
    .references(() => encounter.id),
  billLineId: integer("bill_line_id")
    .notNull()
    .unique()
    .references(() => billLine.id),
  amount: integer("amount").notNull(),
  percent: integer("percent"),
  reason: text("reason", { enum: DISCOUNT_REASONS }).notNull(),
  note: text("note"),
  requestId: integer("request_id")
    .unique()
    .references(() => discountRequest.id),
  givenBy: integer("given_by")
    .notNull()
    .references(() => appUser.id),
  givenAt: ts("given_at").notNull(),
});

export type DocumentCounter = typeof documentCounter.$inferSelect;
export type Receipt = typeof receipt.$inferSelect;
export type Refund = typeof refund.$inferSelect;
export type DiscountRequest = typeof discountRequest.$inferSelect;
export type BillDiscount = typeof billDiscount.$inferSelect;

/**
 * Medication Administration Record (MAR, owner decisions 28 Nov 2026;
 * migration 0032). An inpatient's medicines are the prescription lines a
 * doctor ordered on the stay's encounter at or after the admission. Their due
 * times come from the frequency (@/lib/mar: 1-0-0 08:00, 0-1-0 14:00, 0-0-1
 * 21:00, 1-0-1 08:00 and 20:00, 1-1-1 08:00, 14:00 and 20:00, 1-1-1-1 06:00,
 * 12:00, 18:00 and 24:00, STAT at the order, SOS when required) and run for
 * the duration, until a doctor stops the medicine or the patient is
 * discharged.
 *
 * medication_administration: one row per dose a nurse or a doctor records,
 * only ever inserted. `due_at` is the scheduled time it answers (one row per
 * scheduled dose: a partial UNIQUE index in SQL), or NULL for a dose given
 * when required (SOS) or on a line with no set times, which is always
 * "given". Given carries the time it was actually given; held, refused and
 * missed carry a reason instead.
 */
export const medicationAdministration = pgTable("medication_administration", {
  id: serial("id").primaryKey(),
  prescriptionId: integer("prescription_id")
    .notNull()
    .references(() => prescription.id),
  admissionId: integer("admission_id")
    .notNull()
    .references(() => admission.id),
  dueAt: ts("due_at"),
  outcome: text("outcome", { enum: ["given", "held", "refused", "missed"] }).notNull(),
  administeredAt: ts("administered_at"),
  reason: text("reason"),
  note: text("note"),
  recordedBy: integer("recorded_by")
    .notNull()
    .references(() => appUser.id),
  recordedAt: ts("recorded_at").notNull(),
});

/**
 * A doctor stopping an inpatient medicine before its duration ends (0032):
 * at most one per prescription line, with the reason. Doses due after the
 * stop leave the chart; those before it stay as recorded.
 */
export const medicationStop = pgTable("medication_stop", {
  id: serial("id").primaryKey(),
  prescriptionId: integer("prescription_id")
    .notNull()
    .unique()
    .references(() => prescription.id),
  reason: text("reason").notNull(),
  stoppedBy: integer("stopped_by")
    .notNull()
    .references(() => appUser.id),
  stoppedAt: ts("stopped_at").notNull(),
});

export type MedicationAdministration = typeof medicationAdministration.$inferSelect;
export type MedicationStop = typeof medicationStop.$inferSelect;

/* ── Equipment maintenance (0033; owner decisions, 29 Nov 2026) ─────────── */

/** A maintenance plan's kind: routine preventive maintenance, or calibration. */
export const MAINTENANCE_PLAN_KINDS = ["preventive", "calibration"] as const;
/** A ticket's kind: a breakdown reported by staff, or a planned job raised from a plan. */
export const MAINTENANCE_TICKET_KINDS = ["breakdown", "preventive", "calibration"] as const;
/** A ticket's states: open (reported), in progress, on hold (parts or vendor), resolved, or cancelled. */
export const MAINTENANCE_TICKET_STATUSES = ["open", "in_progress", "on_hold", "resolved", "cancelled"] as const;
export const MAINTENANCE_PRIORITIES = ["low", "normal", "urgent"] as const;
/** What one ticket event did. */
export const MAINTENANCE_EVENT_ACTIONS = ["reported", "assigned", "started", "on_hold", "resumed", "note", "resolved", "cancelled"] as const;

/**
 * A recurring job on one asset: preventive maintenance or calibration every
 * `intervalDays`, next due on `nextDue`. Resolving a planned ticket moves
 * `nextDue` on from the day it was done. At most one active plan per asset and
 * kind (a partial UNIQUE index in SQL). Deactivated, never deleted. CHECKs in SQL.
 */
export const maintenancePlan = pgTable("maintenance_plan", {
  id: serial("id").primaryKey(),
  assetId: integer("asset_id")
    .notNull()
    .references(() => asset.id),
  kind: text("kind", { enum: MAINTENANCE_PLAN_KINDS }).notNull(),
  intervalDays: integer("interval_days").notNull(),
  nextDue: date("next_due", { mode: "string" }).notNull(),
  vendor: text("vendor"),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdBy: integer("created_by")
    .notNull()
    .references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
});

/**
 * One maintenance job on one asset: a breakdown any staff member reported, or
 * a planned preventive or calibration job (with its plan). Worked by the
 * maintenance team (the Maintenance module) and the administrator. Its
 * history is in maintenance_event. Never deleted. CHECKs in SQL.
 */
export const maintenanceTicket = pgTable("maintenance_ticket", {
  id: serial("id").primaryKey(),
  assetId: integer("asset_id")
    .notNull()
    .references(() => asset.id),
  planId: integer("plan_id").references(() => maintenancePlan.id),
  kind: text("kind", { enum: MAINTENANCE_TICKET_KINDS }).notNull(),
  status: text("status", { enum: MAINTENANCE_TICKET_STATUSES }).notNull(),
  priority: text("priority", { enum: MAINTENANCE_PRIORITIES }).notNull(),
  problem: text("problem").notNull(),
  reportedBy: integer("reported_by")
    .notNull()
    .references(() => appUser.id),
  reportedAt: ts("reported_at").notNull(),
  assignedTo: integer("assigned_to").references(() => appUser.id),
  /** On resolving: what was done, the cost in whole rupees (0 under warranty or AMC), and who did it. */
  resolution: text("resolution"),
  cost: integer("cost"),
  vendor: text("vendor"),
  resolvedBy: integer("resolved_by").references(() => appUser.id),
  resolvedAt: ts("resolved_at"),
  updatedAt: ts("updated_at").notNull(),
});

/** Every step of a maintenance ticket, only ever inserted. */
export const maintenanceEvent = pgTable("maintenance_event", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id")
    .notNull()
    .references(() => maintenanceTicket.id),
  action: text("action", { enum: MAINTENANCE_EVENT_ACTIONS }).notNull(),
  note: text("note"),
  byUser: integer("by_user")
    .notNull()
    .references(() => appUser.id),
  at: ts("at").notNull(),
});

/* ── Department requests (0033; owner decisions, 29 Nov 2026) ───────────── */

/** Replace an existing asset, or add a new item to the department. */
export const DEPARTMENT_REQUEST_KINDS = ["replacement", "new_item"] as const;
/**
 * A department request's states. maintenance_check (a replacement waiting for
 * the maintenance team to confirm it cannot be repaired), pending (with an
 * approver) and returned (with the raiser, for changes) are open; approved,
 * rejected and withdrawn are closed.
 */
export const DEPARTMENT_REQUEST_STATUSES = ["maintenance_check", "pending", "returned", "approved", "rejected", "withdrawn"] as const;
export const DEPARTMENT_REQUEST_URGENCIES = ["routine", "urgent"] as const;
/** What one step of a department request did. */
export const DEPARTMENT_REQUEST_ACTIONS = [
  "raised",
  "resubmitted",
  "replace_confirmed",
  "repairable",
  "approved",
  "rejected",
  "returned",
  "withdrawn",
] as const;
/** In what capacity the step's login acted. */
export const DEPARTMENT_REQUEST_STEP_ROLES = ["raiser", "maintenance", "manager", "admin"] as const;

/**
 * A Head of Department's (or deputy's) request to replace an asset of the
 * department or add a new item to it. A replacement goes first to the
 * maintenance team (maintenance_check); then, like a new item, up the HOD's
 * reporting line, each approver final within their approval limit, the
 * administrator always final. `currentApprover` is the login it waits on
 * (null while it waits on the maintenance team, the administrator or the
 * raiser, or is closed). Never deleted. CHECKs in SQL.
 */
export const departmentRequest = pgTable("department_request", {
  id: serial("id").primaryKey(),
  departmentId: integer("department_id")
    .notNull()
    .references(() => department.id),
  kind: text("kind", { enum: DEPARTMENT_REQUEST_KINDS }).notNull(),
  /** The asset to replace (replacement only). */
  assetId: integer("asset_id").references(() => asset.id),
  itemName: text("item_name").notNull(),
  quantity: integer("quantity").notNull(),
  /** Estimated cost in whole rupees, at least 1. */
  estimatedAmount: integer("estimated_amount").notNull(),
  justification: text("justification").notNull(),
  urgency: text("urgency", { enum: DEPARTMENT_REQUEST_URGENCIES }).notNull(),
  status: text("status", { enum: DEPARTMENT_REQUEST_STATUSES }).notNull(),
  currentApprover: integer("current_approver").references(() => appUser.id),
  raisedBy: integer("raised_by")
    .notNull()
    .references(() => appUser.id),
  raisedAt: ts("raised_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
  decidedAt: ts("decided_at"),
});

/** Every step of a department request, only ever inserted. */
export const departmentRequestStep = pgTable("department_request_step", {
  id: serial("id").primaryKey(),
  requestId: integer("request_id")
    .notNull()
    .references(() => departmentRequest.id),
  action: text("action", { enum: DEPARTMENT_REQUEST_ACTIONS }).notNull(),
  role: text("role", { enum: DEPARTMENT_REQUEST_STEP_ROLES }).notNull(),
  comment: text("comment"),
  byUser: integer("by_user")
    .notNull()
    .references(() => appUser.id),
  at: ts("at").notNull(),
});

export type MaintenancePlan = typeof maintenancePlan.$inferSelect;
export type MaintenanceTicket = typeof maintenanceTicket.$inferSelect;
export type MaintenanceEvent = typeof maintenanceEvent.$inferSelect;
export type DepartmentRequest = typeof departmentRequest.$inferSelect;
export type DepartmentRequestStep = typeof departmentRequestStep.$inferSelect;

/* ── Background jobs (0034_background_jobs) ─────────────────────────────────
 * CHECKs and indexes in drizzle/0034_background_jobs.sql. Until 0034 is
 * applied to a database, the job runner, the Background Jobs page and the
 * header bell treat these tables as absent (SQLSTATE 42P01) and say so.
 * ──────────────────────────────────────────────────────────────────────────── */

/** How a job run was started: Vercel Cron, the offline runner (scripts/jobs.ts), or the runner's --force. */
export const JOB_TRIGGERS = ["cron", "cli", "forced"] as const;
/** running (claimed), ok, failed (retried by the next call in the same period). */
export const JOB_RUN_STATUSES = ["running", "ok", "failed"] as const;
/** info alerts are read on the Background Jobs page; warn and critical also reach the header bell. */
export const JOB_ALERT_SEVERITIES = ["info", "warn", "critical"] as const;

/**
 * One run of one background job for one period (`runKey`: the IST quarter
 * hour, hour, day or month the job runs once in). UNIQUE (job, run_key) is
 * the idempotency: a second call in the same period finds the row and does
 * nothing, unless the first failed or was left running past its timeout.
 * `details` is the job's small JSON report (counts, the day's collections by
 * mode). Never deleted by the jobs. CHECKs in SQL.
 */
export const jobRun = pgTable(
  "job_run",
  {
    id: serial("id").primaryKey(),
    job: text("job").notNull(),
    runKey: text("run_key").notNull(),
    trigger: text("trigger", { enum: JOB_TRIGGERS }).notNull(),
    status: text("status", { enum: JOB_RUN_STATUSES }).notNull(),
    attempts: integer("attempts").notNull().default(1),
    startedAt: ts("started_at").notNull(),
    finishedAt: ts("finished_at"),
    summary: text("summary"),
    alerts: integer("alerts").notNull().default(0),
    details: jsonb("details").$type<Record<string, unknown>>(),
  },
  (t) => [unique("job_run_job_run_key_unique").on(t.job, t.runKey)]
);

/**
 * An alert a background job raised, for a role (`audienceRole`) or one login
 * (`audienceUserId`; exactly one of the two, a CHECK). `dedupeKey` is unique:
 * the same condition raised again updates the one row (or, for a one-off
 * reminder, leaves it). Shown while `expiresAt` is ahead; never names a
 * patient (counts, wards, request numbers, asset tags). Never deleted by the jobs.
 */
export const jobAlert = pgTable("job_alert", {
  id: serial("id").primaryKey(),
  job: text("job").notNull(),
  dedupeKey: text("dedupe_key").notNull().unique(),
  audienceRole: text("audience_role"),
  audienceUserId: integer("audience_user_id").references(() => appUser.id),
  severity: text("severity", { enum: JOB_ALERT_SEVERITIES }).notNull(),
  text: text("text").notNull(),
  href: text("href"),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
  runId: integer("run_id").references(() => jobRun.id),
});

/**
 * The nightly bed census: one row per ward per IST day, the beds in each
 * state when the job ran (a re-run the same day replaces the figures). Read
 * only by reports; never edited by a person. CHECKs in SQL.
 */
export const bedCensusSnapshot = pgTable(
  "bed_census_snapshot",
  {
    id: serial("id").primaryKey(),
    day: date("day", { mode: "string" }).notNull(),
    wardId: integer("ward_id")
      .notNull()
      .references(() => ward.id),
    wardName: text("ward_name").notNull(),
    total: integer("total").notNull(),
    occupied: integer("occupied").notNull(),
    vacant: integer("vacant").notNull(),
    reserved: integer("reserved").notNull(),
    cleaning: integer("cleaning").notNull(),
    maintenance: integer("maintenance").notNull(),
    takenAt: ts("taken_at").notNull(),
  },
  (t) => [unique("bed_census_snapshot_day_ward_unique").on(t.day, t.wardId)]
);

export type JobRun = typeof jobRun.$inferSelect;
export type JobAlert = typeof jobAlert.$inferSelect;
export type BedCensusSnapshot = typeof bedCensusSnapshot.$inferSelect;

/* ── AI assistants (0035_ai_assistants) ──────────────────────────────────────
 * CHECKs and indexes in drizzle/0035_ai_assistants.sql. Until 0035 is applied
 * to a database every assistant stays off: a missing table (SQLSTATE 42P01)
 * reads as "no consent" and "cannot audit", so nothing is sent to any model.
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The administrator's AI settings: one row (id 1, CHECKed). Online AI (the
 * anthropic provider) runs only while `allowOnlinePatientData` is true: the
 * administrator's explicit consent that de-identified patient data may leave
 * the hospital. No row, or no table, reads as false (@/lib/ai/server). Changed
 * only by saveAiSettings, with a security event in the same transaction.
 */
export const aiSetting = pgTable("ai_setting", {
  id: integer("id").primaryKey(),
  allowOnlinePatientData: boolean("allow_online_patient_data").notNull().default(false),
  updatedBy: integer("updated_by").references(() => appUser.id),
  updatedAt: ts("updated_at"),
});

/**
 * Every AI request, for audit: who asked, which assistant, which provider and
 * model, for which patient and encounter (internal ids only), a SHA-256 of
 * the de-identified prompt (never the prompt), how many identifiers were
 * removed, the de-identified answer, how long it took, and what the clinician
 * did with it (accepted into the form, or rejected). Inserted once per
 * request; only the outcome is set later, once, by the login that asked.
 * CHECKs in SQL.
 */
export const aiSuggestion = pgTable("ai_suggestion", {
  id: serial("id").primaryKey(),
  feature: text("feature", {
    enum: ["discharge_summary", "icd_coding", "note_tidy", "triage", "interactions", "lab_explainer", "claim_check"],
  }).notNull(),
  provider: text("provider", { enum: ["local", "anthropic"] }).notNull(),
  model: text("model").notNull(),
  requestedBy: integer("requested_by")
    .notNull()
    .references(() => appUser.id),
  requestedAt: ts("requested_at").notNull(),
  patientId: integer("patient_id").references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  inputHash: text("input_hash").notNull(),
  inputChars: integer("input_chars").notNull(),
  redactions: integer("redactions").notNull(),
  /** ok | failed */
  status: text("status", { enum: ["ok", "failed"] }).notNull(),
  /** On a failed request: timeout | network | http | refused | empty | bad_response | leak. */
  error: text("error"),
  output: text("output"),
  durationMs: integer("duration_ms").notNull(),
  /** accepted | rejected; null until the clinician acts. */
  outcome: text("outcome", { enum: ["accepted", "rejected"] }),
  outcomeAt: ts("outcome_at"),
});

export type AiSetting = typeof aiSetting.$inferSelect;
export type AiSuggestion = typeof aiSuggestion.$inferSelect;

/* ── Hospital Operations: Laundry & Housekeeping (0038) ──────────────────────
 * Laundry Management: linen collection, batch washing, inventory tracking.
 * Housekeeping Management: task scheduling, checklists, cleaning requests.
 * No patient data: isolation is by hospital context (hospitalProfile),
 * tracked via the createdBy / assignedTo user links.
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * A linen collection request raised by a nurse or ward staff.
 * Workflow: requested → collected → sorting → washing → drying →
 *           folding → quality_check → storage → distributed.
 */
export const laundryRequest = pgTable("laundry_request", {
  id: serial("id").primaryKey(),
  /** Ward or department the linen is coming from. */
  department: text("department").notNull(),
  wardId: integer("ward_id").references(() => ward.id),
  itemType: text("item_type").notNull(),
  qtyRequested: integer("qty_requested").notNull(),
  qtyCollected: integer("qty_collected"),
  priority: text("priority", { enum: ["normal", "urgent"] }).notNull().default("normal"),
  status: text("status", {
    enum: ["requested", "collected", "sorting", "washing", "drying", "folding", "quality_check", "storage", "distributed"],
  })
    .notNull()
    .default("requested"),
  notes: text("notes"),
  batchId: integer("batch_id"),
  createdBy: integer("created_by").references(() => appUser.id),
  collectedBy: integer("collected_by").references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at"),
});

/** A washing batch — groups multiple linen requests processed together. */
export const laundryBatch = pgTable("laundry_batch", {
  id: serial("id").primaryKey(),
  batchNo: text("batch_no").notNull().unique(),
  /** open → washing → drying → folding → quality_check → stored. */
  status: text("status", {
    enum: ["open", "washing", "drying", "folding", "quality_check", "stored"],
  })
    .notNull()
    .default("open"),
  machineNo: text("machine_no"),
  assignedTo: integer("assigned_to").references(() => appUser.id),
  startedAt: ts("started_at"),
  completedAt: ts("completed_at"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull(),
});

/**
 * Linen inventory: dirty and clean counts per item type.
 * One row per item type; upserted on each collection / return.
 */
export const linenInventory = pgTable("linen_inventory", {
  id: serial("id").primaryKey(),
  itemType: text("item_type").notNull(),
  dirtyCount: integer("dirty_count").notNull().default(0),
  cleanCount: integer("clean_count").notNull().default(0),
  damagedCount: integer("damaged_count").notNull().default(0),
  lastUpdated: ts("last_updated").notNull(),
});

/**
 * A housekeeping task: one cleaning job for one location.
 * Workflow: scheduled → assigned → started → (paused →) checklist_done →
 *           verified → completed.
 */
export const hkTask = pgTable("hk_task", {
  id: serial("id").primaryKey(),
  /** Ward, ICU, OT, Room, Washroom, Corridor, Common Area, etc. */
  locationType: text("location_type", {
    enum: ["ward", "icu", "ot", "room", "washroom", "corridor", "common_area", "other"],
  }).notNull(),
  locationName: text("location_name").notNull(),
  taskType: text("task_type", {
    enum: ["routine", "deep_cleaning", "disinfection", "terminal_cleaning"],
  })
    .notNull()
    .default("routine"),
  status: text("status", {
    enum: ["scheduled", "assigned", "started", "paused", "checklist_done", "verified", "completed"],
  })
    .notNull()
    .default("scheduled"),
  priority: text("priority", { enum: ["normal", "high", "urgent"] }).notNull().default("normal"),
  scheduledFor: ts("scheduled_for").notNull(),
  assignedTo: integer("assigned_to").references(() => appUser.id),
  assignedBy: integer("assigned_by").references(() => appUser.id),
  startedAt: ts("started_at"),
  pausedAt: ts("paused_at"),
  completedAt: ts("completed_at"),
  verifiedBy: integer("verified_by").references(() => appUser.id),
  verifiedAt: ts("verified_at"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull(),
});

/** One item in a housekeeping task checklist. */
export const hkChecklistItem = pgTable("hk_checklist_item", {
  id: serial("id").primaryKey(),
  taskId: integer("task_id")
    .notNull()
    .references(() => hkTask.id),
  itemName: text("item_name").notNull(),
  isDone: boolean("is_done").notNull().default(false),
  doneAt: ts("done_at"),
  doneBy: integer("done_by").references(() => appUser.id),
});

/**
 * A cleaning request raised by any login (nurse, doctor, front desk).
 * Converted to an hkTask by a Housekeeping Supervisor.
 */
export const hkRequest = pgTable("hk_request", {
  id: serial("id").primaryKey(),
  locationName: text("location_name").notNull(),
  requestType: text("request_type", {
    enum: ["spot_clean", "full_clean", "disinfection", "waste_removal", "other"],
  })
    .notNull()
    .default("spot_clean"),
  priority: text("priority", { enum: ["normal", "high", "urgent"] }).notNull().default("normal"),
  notes: text("notes"),
  status: text("status", { enum: ["open", "assigned", "completed", "rejected"] })
    .notNull()
    .default("open"),
  requestedBy: integer("requested_by").references(() => appUser.id),
  taskId: integer("task_id").references(() => hkTask.id),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at"),
});

/** Cleaning material inventory item. */
export const cleaningMaterial = pgTable("cleaning_material", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  unit: text("unit").notNull(),
  qtyOnHand: integer("qty_on_hand").notNull().default(0),
  reorderLevel: integer("reorder_level").notNull().default(0),
  lastUpdated: ts("last_updated").notNull(),
});

export type LaundryRequest = typeof laundryRequest.$inferSelect;
export type LaundryBatch = typeof laundryBatch.$inferSelect;
export type LinenInventory = typeof linenInventory.$inferSelect;
export type HkTask = typeof hkTask.$inferSelect;
export type HkChecklistItem = typeof hkChecklistItem.$inferSelect;
export type HkRequest = typeof hkRequest.$inferSelect;
export type CleaningMaterial = typeof cleaningMaterial.$inferSelect;

/* ── NMC Compliance (migration 0040) ──────────────────────────────────────────
 * Medical record requests with 72-hour SLA, medical certificate register,
 * and an NMC-specific audit log. No patient data is modified; all additions
 * are additive beside the existing tables.
 * ──────────────────────────────────────────────────────────────────────────── */

export const MRR_TYPES = ["certified_copy", "summary", "referral_letter", "insurance_report", "legal_report", "other"] as const;
export type MrrType = (typeof MRR_TYPES)[number];

export const MRR_STATUS = {
  pending: "Pending",
  identity_verified: "Identity Verified",
  fulfilled: "Fulfilled",
  rejected: "Rejected",
} as const;
export type MrrStatus = keyof typeof MRR_STATUS;

/**
 * Medical record requests raised for a patient (NMC P4, 0040).
 * 72-hour SLA: `due_at` = created_at + 72 hours; overdue when now > due_at and
 * status is pending or identity_verified.
 */
export const medicalRecordRequest = pgTable("medical_record_request", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  requestType: text("request_type", { enum: MRR_TYPES }).notNull(),
  purpose: text("purpose").notNull(),
  requestorName: text("requestor_name").notNull(),
  requestorRelationship: text("requestor_relationship"),
  identityVerifiedBy: integer("identity_verified_by").references(() => appUser.id),
  identityVerifiedAt: ts("identity_verified_at"),
  status: text("status", { enum: ["pending", "identity_verified", "fulfilled", "rejected"] }).notNull().default("pending"),
  assignedTo: integer("assigned_to").references(() => appUser.id),
  dueAt: ts("due_at").notNull(),
  fulfilledAt: ts("fulfilled_at"),
  rejectedReason: text("rejected_reason"),
  createdBy: integer("created_by").references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
});

export const CERT_TYPES = [
  "fitness_certificate",
  "sick_leave_certificate",
  "disability_certificate",
  "birth_certificate",
  "death_certificate",
  "medico_legal_certificate",
  "other",
] as const;
export type CertType = (typeof CERT_TYPES)[number];

/**
 * Medical certificate register (NMC P5, 0040).
 * Each issued certificate is recorded with the issuing doctor, the patient,
 * validity period and purpose.
 */
export const medicalCertificate = pgTable("medical_certificate", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  certType: text("cert_type", { enum: CERT_TYPES }).notNull(),
  issuedBy: integer("issued_by").notNull().references(() => appUser.id),
  issuedAt: ts("issued_at").notNull(),
  validFrom: text("valid_from").notNull(),
  validUntil: text("valid_until"),
  purpose: text("purpose"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull(),
});

/**
 * NMC compliance audit log (0040).
 * Records every verification decision, signing event, and MRR action with
 * who performed it and when. Only ever inserted.
 */
export const nmcAuditLog = pgTable("nmc_audit_log", {
  id: serial("id").primaryKey(),
  eventType: text("event_type").notNull(),
  performedBy: integer("performed_by").references(() => appUser.id),
  patientId: integer("patient_id").references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  entityType: text("entity_type"),
  entityId: integer("entity_id"),
  details: jsonb("details").$type<Record<string, unknown>>(),
  createdAt: ts("created_at").notNull(),
});

export type MedicalRecordRequest = typeof medicalRecordRequest.$inferSelect;
export type MedicalCertificate = typeof medicalCertificate.$inferSelect;
export type NmcAuditLog = typeof nmcAuditLog.$inferSelect;
