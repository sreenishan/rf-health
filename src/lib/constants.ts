/**
 * Resolved FILL block for this demo build.
 * The client's real logo goes at /public/logo.png — dropping it in place needs
 * no code change. Everything else on the letterhead reads from `hospital_profile`
 * in the database, which is seeded from HOSPITAL below.
 */

/**
 * Hospital identity. Everything on the printed letterhead comes from here,
 * seeded once into `hospital_profile`.
 *
 * This is deliberately a neutral placeholder: replace these eight values and
 * drop a logo at /public/logo.png, and the whole system — screens, printed
 * prescription, discharge summary and bill — carries the new hospital. No
 * other file needs to change.
 */
export const HOSPITAL = {
  name: "RF Hospital",
  tagline: "Multi-Specialty Hospital",
  address: "Plot 24, Hospital Road, Civil Lines, Pune 411001",
  phone: "020 4100 2200",
  email: "frontdesk@rfhospital.example",
  logoUrl: "/logo.png",
  regNo: "SMC/HOSP/2011/4471",
  gstin: "27AABCC1234D1ZQ",
} as const;

/**
 * UHID pattern: RFH/<year>/00XXX. The year is the record's own (registration
 * for a UHID); build every number through `@/lib/numbering`, never from today.
 */
export const UHID_PREFIX = "RFH";

/*
 * Specialties (departments) are not constants: they are a database master
 * (Masters, Specialties). Read them, their note template and their surgery flag
 * through `@/lib/specialties`; never list specialty names in code.
 */

/**
 * Room tariff master, at 2026 Pune multi-specialty rates. Ordered cheapest
 * first: General < Semi-Private < Private < ICU. The Semi-Private and Private
 * rates are the two the final bill leans on — a TPA covers room rent at the
 * Semi-Private rate, so the gap between them is the patient-borne differential
 * on a Private bed (§5.11). Keep PAYERS below in step with these numbers.
 */
export const WARDS = [
  { name: "General Ward", roomType: "General", dailyRate: 2500 },
  { name: "Semi-Private", roomType: "Semi-Private", dailyRate: 4500 },
  { name: "Private", roomType: "Private", dailyRate: 12000 },
  { name: "ICU", roomType: "ICU", dailyRate: 19500 },
] as const;

/**
 * Payer master. `coveredRoomRate` is the per-day room rent the payer will bear;
 * anything above it becomes a patient-borne differential on the final bill (§5.11).
 * Both TPAs cover at the Semi-Private rate, so a Private admission produces the
 * room-rent differential the demo is built to show. The corporate scheme covers
 * a Private room outright, which is what its zero co-pay is worth.
 *
 * These rates mirror WARDS above — TPA `coveredRoomRate` is the Semi-Private
 * daily rate, corporate is the Private daily rate. Move a ward tariff and move
 * these with it, or the differential stops meaning what the bill says it means.
 */
export const PAYERS = [
  { name: "Cash", type: "cash", copayPercent: 100, coveredRoomRate: 0 },
  { name: "Arogya TPA Services", type: "tpa", copayPercent: 10, coveredRoomRate: 4500 },
  { name: "Nationwide Health TPA", type: "tpa", copayPercent: 20, coveredRoomRate: 4500 },
  { name: "Meridian Software Pvt Ltd", type: "corporate", copayPercent: 0, coveredRoomRate: 12000 },
] as const;

/* ── Encounter lifecycle ─────────────────────────────────────────────────────
 * Forward-only. Never write a status string literal into a screen — import
 * from here so every queue, badge, and filter agrees. */

export const ENCOUNTER_STATUS = {
  waiting: "Waiting",
  vitals_done: "Vitals Done",
  in_consultation: "In Consultation",
  consulted: "Consulted",
  admission_advised: "Admission Advised",
  admitted: "Admitted",
  discharged: "Discharged",
  billed: "Billed",
  // The two terminal closures of an OPD or casualty visit (VISIT_CLOSURE_REASONS
  // below; the rules are in @/lib/visit-closure). Not stages of the lifecycle,
  // so not in ENCOUNTER_STATUS_ORDER.
  entered_in_error: "Entered in Error",
  left_unseen: "Left Without Being Seen",
} as const;
export type EncounterStatus = keyof typeof ENCOUNTER_STATUS;

/**
 * The lifecycle, in order. The visit closures are not in it: a closed visit
 * is never "behind" or "past" any stage, so an ordering comparison must first
 * leave closed visits out (isClosedVisit in @/lib/visit-closure).
 */
export const ENCOUNTER_STATUS_ORDER: EncounterStatus[] = [
  "waiting",
  "vitals_done",
  "in_consultation",
  "consulted",
  "admission_advised",
  "admitted",
  "discharged",
  "billed",
];

/** Semantic tone per status — consumed by <StatusBadge>. */
export const STATUS_TONE: Record<EncounterStatus, "neutral" | "info" | "warn" | "ok" | "done"> = {
  waiting: "neutral",
  vitals_done: "ok",
  in_consultation: "info",
  consulted: "done",
  admission_advised: "warn",
  admitted: "done",
  discharged: "done",
  billed: "done",
  entered_in_error: "neutral",
  left_unseen: "neutral",
};

/**
 * How an OPD or casualty visit is closed without a consultation (owner
 * decision, GAP-004 / GAP-009), and the fixed reasons for each. A reason names
 * its closure: no reason appears under both.
 */
export const VISIT_CLOSURE_REASONS = {
  entered_in_error: ["Wrong patient", "Wrong consultant or department", "Duplicate visit"],
  left_unseen: [
    "Left before being called in",
    "Did not answer when called",
    "Declined to wait",
    "Went to another hospital",
  ],
} as const;
export type VisitClosure = keyof typeof VISIT_CLOSURE_REASONS;

export const BILL_CATEGORIES = [
  "Consultation",
  "Room Rent",
  "Laboratory",
  "Pharmacy",
  "Procedure",
  "Nursing",
  "Other",
] as const;

export const ROLE_LABEL: Record<string, string> = {
  front_desk: "Front Desk",
  doctor: "Doctor",
  nurse: "Nurse",
  billing: "Billing",
  lab: "Laboratory",
  radiology: "Radiology",
  pharmacy: "Pharmacy",
  insurance: "Insurance Desk",
  mrd: "Medical Records",
  admin: "Administrator",
};

export const SHIFTS = ["Morning (8am–2pm)", "Evening (2pm–8pm)", "Night (8pm–8am)"] as const;

/* ── HMIS module vocabulary ──────────────────────────────────────────────────
 * Shared so every module names the same thing the same way. Never write one of
 * these strings into a screen — import it, as with ENCOUNTER_STATUS above. */

/** Casualty acuity. Red is seen immediately; green can wait for a slot. */
export const TRIAGE_LEVELS = [
  { value: "red", label: "Red: immediate", tone: "critical" },
  { value: "amber", label: "Amber: urgent", tone: "warn" },
  { value: "green", label: "Green: standard", tone: "ok" },
] as const;

export const ARRIVAL_MODES = ["Walk-in", "Ambulance", "Referred", "Police case"] as const;

export const APPOINTMENT_STATUS = {
  booked: "Booked",
  confirmed: "Confirmed",
  arrived: "Arrived",
  seen: "Seen",
  cancelled: "Cancelled",
  no_show: "No-show",
} as const;

/** Why a booked slot was given up. The first is the default on the form. */
export const CANCEL_REASONS = [
  "Patient requested cancellation",
  "Patient unwell or admitted elsewhere",
  "Consultant unavailable",
  "Booked in error",
  "Duplicate booking",
] as const;

/** Why a bed is out of service. */
export const MAINTENANCE_REASONS = [
  "Bed or mattress repair",
  "Electrical or call-bell fault",
  "Oxygen or suction point service",
  "Deep cleaning after infection case",
  "Plumbing or bathroom repair",
] as const;

/**
 * Why an admitted patient is moved to another bed (GAP-005, owner decision).
 * The move is made by a nurse or the front desk, to a vacant bed in any ward;
 * an optional note may add detail. Rules: @/lib/transfers.
 */
export const BED_TRANSFER_REASONS = [
  "Clinical need",
  "Isolation required",
  "Step-up of care",
  "Step-down of care",
  "Patient or family request",
  "Bed or ward maintenance",
] as const;

/**
 * Why the treating consultant of an admitted patient changes (GAP-005, owner
 * decision). Recorded by a doctor; an optional note may add detail.
 */
export const CONSULTANT_CHANGE_REASONS = [
  "Care transferred to another specialty",
  "Consultant unavailable or on leave",
  "Patient or family request",
  "Referred for specialist management",
  "Unit or team change",
] as const;

/** Consulting hours are booked as fixed slots so a day reads as a grid. */
export const SLOT_TIMES = [
  "09:00", "09:15", "09:30", "09:45", "10:00", "10:15", "10:30", "10:45",
  "11:00", "11:15", "11:30", "11:45", "12:00", "12:15", "12:30", "12:45",
  "16:00", "16:15", "16:30", "16:45", "17:00", "17:15", "17:30", "17:45",
] as const;

export const SPECIMENS = [
  "Whole blood (EDTA)", "Serum", "Plasma (fluoride)", "Urine", "Stool", "Sputum", "Swab",
] as const;

export const LAB_ORDER_STATUS = {
  ordered: "Ordered",
  collected: "Sample Collected",
  resulted: "Result Entered",
  validated: "Validated",
} as const;

export const MODALITIES = ["X-Ray", "Ultrasound", "CT", "MRI", "ECG", "Echo"] as const;

export const RADIOLOGY_STATUS = {
  ordered: "Ordered",
  performed: "Performed",
  reported: "Reported",
} as const;

export const DRUG_FORMS = [
  "Tablet", "Capsule", "Syrup", "Injection", "IV Fluid", "Ointment", "Drops", "Sachet",
] as const;

export const PREAUTH_STATUS = {
  requested: "Requested",
  approved: "Approved",
  partially_approved: "Partially Approved",
  rejected: "Rejected",
} as const;

export const CLAIM_STATUS = {
  submitted: "Submitted",
  queried: "Query Raised",
  settled: "Settled",
  rejected: "Rejected",
} as const;

export const INDENT_STATUS = { requested: "Requested", issued: "Issued" } as const;

export const DIAGNOSIS_TYPES = ["primary", "secondary"] as const;

/** Registration pick-lists, shared by the register and edit forms. */
export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export const SEXES = ["M", "F", "O"] as const;

/** Why a patient's registration details were corrected. */
export const EDIT_REASONS = [
  "Spelling or typing correction",
  "Patient provided updated details",
  "Registration error at the desk",
  "Clinical flag update (blood group or allergy)",
] as const;

/** Why a final bill was voided. */
export const VOID_REASONS = [
  "Incorrect charges posted",
  "Wrong payer or co-pay applied",
  "Charges missing from the bill",
  "Duplicate bill raised",
] as const;

/**
 * Why one charge line was reversed on a voided bill (GAP-010). The voided bill's
 * "Incorrect charges posted", narrowed to the line. A charge at the wrong rate
 * or quantity is reversed and then added again correctly.
 */
export const REVERSAL_REASONS = [
  "Charge posted in error",
  "Duplicate charge",
  "Service not provided",
  "Wrong rate or quantity",
  "Charged to the wrong patient or visit",
] as const;

/**
 * Why a lab value was corrected before its report was released, or amended
 * after (GAP-008). The same list for both: what went wrong on the bench does
 * not change with the release.
 */
export const LAB_CORRECTION_REASONS = [
  "Transcription error",
  "Wrong unit used",
  "Wrong sample tested",
  "Analyser re-run",
  "Entered against the wrong analyte",
] as const;

/** Why an addendum was added to a signed radiology report (GAP-008). */
export const ADDENDUM_REASONS = [
  "Additional finding",
  "Correction of an error in the report",
  "Comparison with a prior study",
  "Answer to a clinician's query",
  "Second reading",
] as const;

/** Why an appointment was moved to another slot. */
export const RESCHEDULE_REASONS = [
  "Patient requested another time",
  "Consultant unavailable at the booked time",
  "Clinic schedule changed",
  "Booked in the wrong slot",
] as const;
