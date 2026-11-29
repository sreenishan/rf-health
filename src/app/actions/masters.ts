"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, isNull, ne, notExists, or, sql } from "drizzle-orm";
import {
  bed,
  bedOccupancy,
  consultant,
  consultantSpecialty,
  db,
  drug,
  drugBatch,
  hospitalProfile,
  icdCode,
  appUser,
  payer,
  prescription,
  service,
  session,
  specialty,
  ward,
  wardIndent,
  type AppUser,
  type Payer, first, one } from "@/lib/db";
import { flash } from "@/lib/flash";
import { authorize, SESSION_COOKIE } from "@/lib/auth";
import { refuseOnPublicDemo } from "@/lib/public-demo";
import { hashPassword, passwordProblem, passwordsRequiredProblem } from "@/lib/passwords";
import { ROLE_LABEL } from "@/lib/role-labels";
import { isDrugForm } from "@/lib/drug-identity";
import { recordSecurityEvent, requestSource, type RequestSource } from "@/lib/security-log";
import { changedFields, loginSaveEvents, specialtyFieldEvent, type Change } from "@/lib/security-events";
import { clearFailuresIn, lockUsername, recentFailureCount } from "@/lib/sign-in-throttle";
import { FAILURE_WINDOW_MS, isLocked } from "@/lib/sign-in-lock";
import { isDesignation } from "@/lib/designations";
import { PHOTO_PATH_REFUSED, isSiteAssetPath } from "@/lib/asset-path";
import {
  alreadySent,
  alreadySubmitted,
  claimSubmission,
  sentOnce,
  submissionOf,
  type Submission,
} from "@/lib/submission";
import {
  SPECIALTY_FIELD_TYPES,
  addSpecialtyField,
  isNoteTemplateKey,
  moveSpecialtyField as moveField,
  parseSpecialtyFields,
  updateSpecialtyField,
  type SpecialtyField,
  type SpecialtyFieldType,
} from "@/lib/templates";

/**
 * Masters & administration — the one module in this application that edits.
 *
 * Everything else here is forward-only: a record is created and moves through
 * its lifecycle, and nothing is ever amended or withdrawn. Reference data is
 * the deliberate exception. A tariff that was keyed in wrong has to be
 * correctable, and an administration module that cannot change a rate is not
 * an administration module.
 *
 * The exception stops at editing. There is **no delete** anywhere in this file,
 * and there should never be one: bill lines point at services, occupancies
 * point at beds, encounters point at consultants and payers. Removing a master
 * row would not tidy the system, it would falsify the history that already
 * refers to it.
 *
 * Every action takes the same shape — read the form, coerce, insert or update
 * on the presence of `id`, revalidate, redirect back to the list with the row
 * flagged so the screen can confirm what it just wrote.
 *
 * Every change is a security event (HMIS-019): who changed which master row,
 * each field's old and new value, written in the same transaction as the
 * change, so a change is never saved without its record. A save that changes
 * nothing records nothing. Logins and demo mode record their own events, and
 * never a password.
 */

/** The transaction a save runs in. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** One masters change, recorded in the transaction that made it. */
async function recordMasterChange(
  tx: Tx,
  actorId: number,
  source: RequestSource,
  m: { entity: string; entityId: number | null; created: boolean; summary: string; changes: Change[] }
): Promise<void> {
  if (!m.created && m.changes.length === 0) return;
  await recordSecurityEvent(tx, {
    action: m.created ? "master.created" : "master.updated",
    actorId,
    entity: m.entity,
    entityId: m.entityId,
    summary: m.summary,
    changes: m.changes,
    source,
  });
}

const PROFILE_LABELS = {
  name: "Name",
  address: "Address",
  phone: "Phone",
  email: "Email",
  logoUrl: "Logo URL",
  regNo: "Registration number",
  gstin: "GSTIN",
};
const SERVICE_LABELS = { name: "Name", category: "Category", rate: "Rate" };
const WARD_LABELS = { name: "Name", roomType: "Room type", dailyRate: "Daily rate" };
const BED_LABELS = { bedNumber: "Bed number", ward: "Ward" };
const CONSULTANT_LABELS = {
  name: "Name",
  qualification: "Qualification",
  regNo: "Registration number",
  department: "Specialty",
  photoUrl: "Photo URL",
  designation: "Designation",
  status: "Status",
};
const SPECIALTY_LABELS = { name: "Name", templateKey: "Note template", performsSurgery: "Performs surgery", status: "Status" };
const DRUG_LABELS = {
  name: "Name",
  form: "Form",
  strength: "Strength",
  unitRate: "Unit rate",
  reorderLevel: "Reorder level",
  scheduleClass: "Schedule",
};
const PAYER_LABELS = { name: "Name", type: "Type", copayPercent: "Co-pay %", coveredRoomRate: "Covered room rate" };
const ICD_LABELS = { code: "Code", title: "Title", chapter: "Chapter" };

/* ── Form reading ────────────────────────────────────────────────────────── */

function str(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

/** Optional text column — an empty box stores NULL, not "". */
function nullable(fd: FormData, key: string): string | null {
  return str(fd, key) || null;
}

/** Whole rupees and whole counts. Never a float, never NaN, never negative. */
function int(fd: FormData, key: string, fallback = 0): number {
  const n = Math.round(Number(str(fd, key)));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Row id being edited, or null when the form is creating. */
function idOf(fd: FormData): number | null {
  const n = Number(str(fd, "id"));
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Back to the list. A successful save has already queued its toast. */
function done(path: string, _savedId: number | null): never {
  revalidatePath("/masters");
  revalidatePath(path);
  redirect(path);
}

/* ════════════════════════════════════════════════════════════════════════════
 * HOSPITAL PROFILE — the letterhead
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * The eight values every printed document renders through. Editing this row
 * re-brands the prescription, the discharge summary and the final bill at once
 * — which is why the whole application layout is revalidated, not one path.
 */
export async function saveHospitalProfile(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  // Locked on the public demo (@/lib/public-demo): the letterhead is everyone's.
  await refuseOnPublicDemo(me, "saveHospitalProfile", "/masters");
  const values = {
    name: str(formData, "name"),
    address: str(formData, "address"),
    phone: str(formData, "phone"),
    email: str(formData, "email"),
    logoUrl: nullable(formData, "logoUrl"),
    regNo: str(formData, "regNo"),
    gstin: str(formData, "gstin"),
  };

  const source = await requestSource();
  await db.transaction(async (tx) => {
    const existing = await tx.select().from(hospitalProfile).for("update").then(first);
    const savedId = existing
      ? ((await tx.update(hospitalProfile).set(values).where(eq(hospitalProfile.id, existing.id))), existing.id)
      : (await tx.insert(hospitalProfile).values(values).returning({ id: hospitalProfile.id }).then(one)).id;
    await recordMasterChange(tx, me.id, source, {
      entity: "hospital_profile",
      entityId: savedId,
      created: !existing,
      summary: existing ? "Changed the hospital profile" : "Added the hospital profile",
      changes: changedFields(existing ?? null, values, PROFILE_LABELS),
    });
  });

  // The letterhead is on every printed page in the application.
  revalidatePath("/", "layout");
  await flash("Hospital profile saved.");
  redirect("/masters");
}

/* ════════════════════════════════════════════════════════════════════════════
 * SERVICES AND TARIFFS
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * A chargeable service and its rate. Changing a rate here changes what the
 * NEXT charge is posted at — bill lines already posted keep the rate they were
 * billed at, because the amount is stored on the line and never recomputed.
 */
export async function saveService(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const values = {
    name: str(formData, "name"),
    category: str(formData, "category"),
    rate: int(formData, "rate"),
  };
  if (!values.name || !values.category) done("/masters/services", null);

  const source = await requestSource();
  const sent = submissionOf(formData, "saveService", me.id);
  const savedId = await sentOnce("/masters/services", () => db.transaction(async (tx) => {
    const before = id ? await tx.select().from(service).where(eq(service.id, id)).for("update").then(first) : undefined;
    // An id that is not in the master: nothing to change, nothing recorded.
    if (id && !before) return id;
    // A new service: the same form sent twice adds it once.
    if (!id) await claimSubmission(tx, sent);
    const saved = id
      ? ((await tx.update(service).set(values).where(eq(service.id, id))), id)
      : (await tx.insert(service).values(values).returning({ id: service.id }).then(one)).id;
    await recordMasterChange(tx, me.id, source, {
      entity: "service",
      entityId: saved,
      created: !id,
      summary: `${id ? "Changed" : "Added"} service ${values.name}`,
      changes: changedFields(before ?? null, values, SERVICE_LABELS),
    });
    return saved;
  }));

  revalidatePath("/billing");
  await flash("Service saved.");
  done("/masters/services", savedId);
}

/* ════════════════════════════════════════════════════════════════════════════
 * WARDS AND BEDS
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * A ward and its nightly tariff. The tariff is what a bed-day is posted at, so
 * a correction here is felt on the next bed-day posted and on nothing already
 * billed.
 */
export async function saveWard(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const values = {
    name: str(formData, "name"),
    roomType: str(formData, "roomType"),
    dailyRate: int(formData, "dailyRate"),
  };
  if (!values.name || !values.roomType) done("/masters/wards", null);

  const source = await requestSource();
  const sent = submissionOf(formData, "saveWard", me.id);
  const savedId = await sentOnce("/masters/wards", () => db.transaction(async (tx) => {
    const before = id ? await tx.select().from(ward).where(eq(ward.id, id)).for("update").then(first) : undefined;
    if (id && !before) return id;
    // A new ward: the same form sent twice adds it once.
    if (!id) await claimSubmission(tx, sent);
    const saved = id
      ? ((await tx.update(ward).set(values).where(eq(ward.id, id))), id)
      : (await tx.insert(ward).values(values).returning({ id: ward.id }).then(one)).id;
    await recordMasterChange(tx, me.id, source, {
      entity: "ward",
      entityId: saved,
      created: !id,
      summary: `${id ? "Changed" : "Added"} ward ${values.name}`,
      changes: changedFields(before ?? null, values, WARD_LABELS),
    });
    return saved;
  }));

  revalidatePath("/beds");
  revalidatePath("/masters/beds");
  await flash("Ward saved.");
  done("/masters/wards", savedId);
}

/**
 * A bed. Only its number and its ward are editable — `status` is operational,
 * written by admission and discharge, and an administrator flipping it by hand
 * would put the bed board and the occupancy ledger out of step. A bed that is
 * currently occupied keeps its ward: the form disables the selector and this
 * action ignores a ward that does not arrive with it.
 *
 * A stale form can still post a ward for a bed someone has since been admitted
 * into, so the ward move is conditional in the UPDATE itself: same ward, or a
 * bed that is neither flagged occupied nor holding an open occupancy. When that
 * does not match, only the bed number is saved and the administrator is told.
 */
export async function saveBed(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const bedNumber = str(formData, "bedNumber");
  const wardId = Number(str(formData, "wardId"));
  const hasWard = Number.isInteger(wardId) && wardId > 0;

  if (!bedNumber) done("/masters/beds", null);

  const source = await requestSource();
  const sent = submissionOf(formData, "saveBed", me.id);
  const { savedId, wardKept } = await sentOnce("/masters/beds", () => db.transaction(async (tx) => {
    // The bed as the Audit Log names it: its number and its ward's name.
    const view = async (bedId: number) =>
      (await tx
          .select({ bedNumber: bed.bedNumber, ward: ward.name })
          .from(bed)
          .leftJoin(ward, eq(ward.id, bed.wardId))
          .where(eq(bed.id, bedId))
          .then(first)) ?? null;
    if (id) {
      const before = await view(id);
      if (!before) return { savedId: id, wardKept: false };
      const moved = hasWard
        ? await tx.update(bed)
                .set({ bedNumber, wardId })
                .where(
                  and(
                    eq(bed.id, id),
                    or(
                      eq(bed.wardId, wardId),
                      and(
                        ne(bed.status, "occupied"),
                        notExists(
                          tx.select({ id: bedOccupancy.id })
                            .from(bedOccupancy)
                            .where(and(eq(bedOccupancy.bedId, id), isNull(bedOccupancy.toTs)))
                        )
                      )
                    )
                  )
                )
        : null;
      let kept = false;
      if (!moved || moved.rowCount === 0) {
        const renamed = await tx.update(bed).set({ bedNumber }).where(eq(bed.id, id));
        kept = !!moved && renamed.rowCount === 1;
      }
      const after = await view(id);
      await recordMasterChange(tx, me.id, source, {
        entity: "bed",
        entityId: id,
        created: false,
        summary: `Changed bed ${after?.bedNumber ?? bedNumber}`,
        changes: after ? changedFields(before, after, BED_LABELS) : [],
      });
      return { savedId: id, wardKept: kept };
    }
    if (!hasWard) return { savedId: null, wardKept: false };
    // A new bed: the same form sent twice adds it once.
    await claimSubmission(tx, sent);
    const inserted = (await tx.insert(bed).values({ bedNumber, wardId, status: "vacant" }).returning({ id: bed.id }).then(one)).id;
    await recordMasterChange(tx, me.id, source, {
      entity: "bed",
      entityId: inserted,
      created: true,
      summary: `Added bed ${bedNumber}`,
      changes: changedFields(null, (await view(inserted)) ?? { bedNumber }, BED_LABELS),
    });
    return { savedId: inserted, wardKept: false };
  }));

  revalidatePath("/beds");
  if (wardKept) {
    await flash("Bed number saved. The ward was not changed because the bed is occupied.", "warning");
  } else {
    await flash("Bed saved.");
  }
  done("/masters/beds", savedId);
}

/* ════════════════════════════════════════════════════════════════════════════
 * CONSULTANTS
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * A consultant. The registration number and qualification print on the
 * prescription and the discharge summary over that consultant's signature, so
 * a typo here is a typo on a legal document — which is exactly why this is
 * editable.
 */
export async function saveConsultant(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const back = id ? `/masters/consultants?edit=${id}` : "/masters/consultants";
  const designation = str(formData, "designation");
  const status = str(formData, "status");
  const values = {
    name: str(formData, "name"),
    qualification: str(formData, "qualification"),
    regNo: str(formData, "regNo"),
    // The primary specialty (0020): consultant.department always holds its name.
    department: str(formData, "department"),
    photoUrl: nullable(formData, "photoUrl"),
    designation: designation || null,
  };
  if (!values.name || !values.department) done("/masters/consultants", null);
  // A photo is a path on this site or nothing: an outside address would be
  // fetched by every visitor's browser on Book OPD Visit (@/lib/asset-path).
  if (values.photoUrl && !isSiteAssetPath(values.photoUrl)) {
    await flash(PHOTO_PATH_REFUSED, "error");
    redirect(back);
  }
  if (designation && !isDesignation(designation)) {
    await flash("Choose the designation from its list.", "error");
    redirect(back);
  }
  if (status && status !== "active" && status !== "inactive") {
    await flash("Choose whether the consultant is active.", "error");
    redirect(back);
  }

  // The primary specialty is one from the master, found by name ignoring case
  // (the master's names are unique ignoring case; a consultant filed before
  // under another casing still finds it). An active one, unless an edit keeps
  // the consultant where they already are. Never saved without it: the
  // primary link is what keeps the consultant bookable.
  const masterRows = await db.select({ id: specialty.id, name: specialty.name, active: specialty.active }).from(specialty);
  const byName = new Map(masterRows.map((r) => [r.name.toLowerCase(), r]));
  const masterOf = (name: string) => byName.get(name.toLowerCase());
  const current = id
    ? await db.select({ department: consultant.department }).from(consultant).where(eq(consultant.id, id)).then(first)
    : undefined;
  const primarySpecialty = masterOf(values.department);
  if (values.department && !primarySpecialty) {
    await flash(
      `${values.department} is not in the Specialties master, so the consultant could not be booked under it. Choose their primary specialty from the list; nothing was saved.`,
      "error"
    );
    redirect(back);
  }
  if (current?.department.toLowerCase() !== values.department.toLowerCase() && !primarySpecialty?.active) {
    await flash("Choose an active specialty for this consultant.", "error");
    redirect(back);
  }

  // Additional specialties (0020): active ones from the master, or ones this
  // consultant already practises (kept as they are even if since deactivated).
  const additional = [
    ...new Set(
      formData
        .getAll("additional")
        .map((v) => String(v).trim())
        .filter((v) => v && v.toLowerCase() !== values.department.toLowerCase())
    ),
  ];
  const heldBefore = id
    ? new Set(
        (
          await db
            .select({ name: specialty.name })
            .from(consultantSpecialty)
            .innerJoin(specialty, eq(specialty.id, consultantSpecialty.specialtyId))
            .where(and(eq(consultantSpecialty.consultantId, id), eq(consultantSpecialty.active, true)))
        ).map((r) => r.name.toLowerCase())
      )
    : new Set<string>();
  const offRoll = additional.filter((n) => !masterOf(n) || (!masterOf(n)!.active && !heldBefore.has(n.toLowerCase())));
  if (offRoll.length > 0) {
    await flash(`Choose additional specialties from the active ones in the master. Not offered: ${offRoll.join(", ")}.`, "error");
    redirect(back);
  }

  const source = await requestSource();
  const sent = submissionOf(formData, "saveConsultant", me.id);
  const savedId = await sentOnce("/masters/consultants", () => db.transaction(async (tx) => {
    const before = id ? await tx.select().from(consultant).where(eq(consultant.id, id)).for("update").then(first) : undefined;
    if (id && !before) return id;
    // A new consultant: the same form sent twice adds them once.
    if (!id) await claimSubmission(tx, sent);
    // Active unless the form says otherwise; an edit that posts no status keeps it.
    const active = status ? status === "active" : (before?.active ?? true);
    const row = { ...values, active };
    const saved = id
      ? ((await tx.update(consultant).set(row).where(eq(consultant.id, id))), id)
      : (await tx.insert(consultant).values(row).returning({ id: consultant.id }).then(one)).id;

    // The consultant's specialties: the primary and the additional ones active,
    // every other link withdrawn (kept, never deleted). The primary is cleared
    // first, so the one-primary index never sees two at once.
    const links = await tx
      .select({ id: consultantSpecialty.id, specialtyId: consultantSpecialty.specialtyId, isPrimary: consultantSpecialty.isPrimary, active: consultantSpecialty.active })
      .from(consultantSpecialty)
      .where(eq(consultantSpecialty.consultantId, saved))
      .for("update");
    const nameOf = new Map(masterRows.map((r) => [r.id, r.name]));
    const listOf = (rows: { specialtyId: number; isPrimary: boolean; active: boolean }[]) =>
      rows
        .filter((l) => l.active && !l.isPrimary)
        .map((l) => nameOf.get(l.specialtyId) ?? "")
        .filter(Boolean)
        .sort()
        .join(", ") || null;
    const was = listOf(links);
    const wanted = new Map<number, boolean>();
    // Found above (refused without it), so the consultant always keeps an active primary.
    wanted.set(primarySpecialty!.id, true);
    for (const n of additional) if (masterOf(n)!.id !== primarySpecialty!.id) wanted.set(masterOf(n)!.id, false);
    await tx.update(consultantSpecialty).set({ isPrimary: false }).where(eq(consultantSpecialty.consultantId, saved));
    for (const l of links) {
      const isPrimary = wanted.get(l.specialtyId);
      await tx
        .update(consultantSpecialty)
        .set({ isPrimary: isPrimary === true, active: isPrimary !== undefined })
        .where(eq(consultantSpecialty.id, l.id));
    }
    const linked = new Set(links.map((l) => l.specialtyId));
    for (const [specialtyId, isPrimary] of wanted) {
      if (!linked.has(specialtyId)) {
        // The consultant row is locked above, so two saves of one consultant
        // take turns; ON CONFLICT keeps a link added meanwhile by any other
        // path from failing the save on the (consultant, specialty) unique key.
        await tx
          .insert(consultantSpecialty)
          .values({ consultantId: saved, specialtyId, isPrimary, active: true })
          .onConflictDoUpdate({
            target: [consultantSpecialty.consultantId, consultantSpecialty.specialtyId],
            set: { isPrimary, active: true },
          });
      }
    }
    const now = listOf([...wanted].map(([specialtyId, isPrimary]) => ({ specialtyId, isPrimary, active: true })));

    const view = (c: { active: boolean } & Record<string, unknown>) => ({ ...c, status: c.active ? "Active" : "Inactive" });
    const changes = changedFields(before ? view(before) : null, view(row), CONSULTANT_LABELS);
    if (was !== now) changes.push({ field: "Additional specialties", from: was, to: now });
    await recordMasterChange(tx, me.id, source, {
      entity: "consultant",
      entityId: saved,
      created: !id,
      summary: `${id ? "Changed" : "Added"} consultant ${values.name}`,
      changes,
    });
    return saved;
  }));

  revalidatePath("/opd");
  revalidatePath("/calendar");
  revalidatePath("/masters/specialties");
  await flash("Consultant saved.");
  done("/masters/consultants", savedId);
}

/* ════════════════════════════════════════════════════════════════════════════
 * SPECIALTIES
 * ════════════════════════════════════════════════════════════════════════════ */

/** Postgres refused a duplicate value in a unique column or index (SQLSTATE 23505). */
function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "23505" || err?.cause?.code === "23505";
}

/**
 * The duplicate refused was a login's username: app_user's unique username
 * constraint (app_user_username_unique; a copied schema names it
 * app_user_username_key).
 */
function usernameTaken(e: unknown): boolean {
  const err = e as { constraint?: string; cause?: { constraint?: string } } | null;
  const constraint = err?.constraint ?? err?.cause?.constraint ?? "";
  return isUniqueViolation(e) && /^app_user_username_/.test(constraint);
}

/**
 * A specialty: which note template its consultations use, whether it performs
 * surgery, and whether it is offered for booking and for new consultants.
 *
 * The name is set once, on creation, and never changes: consultants, visits
 * and appointments are filed under it by name. It is unique ignoring case,
 * checked here and enforced by a unique index on lower(name).
 *
 * Deactivating a specialty that still has consultants is allowed; the
 * administrator is told how many are still filed under it.
 */
export async function saveSpecialty(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const back = id ? `/masters/specialties?edit=${id}` : "/masters/specialties";
  const templateKey = str(formData, "templateKey");
  const performsSurgery = str(formData, "performsSurgery") === "on";
  // Anything but an explicit "inactive" keeps the specialty active.
  const active = str(formData, "active") !== "inactive";

  if (!isNoteTemplateKey(templateKey)) {
    await flash("Choose a note template from the list.", "error");
    redirect(back);
  }

  const source = await requestSource();
  // The specialty as the Audit Log shows it.
  const view = (s: { name: string; templateKey: string; performsSurgery: boolean; active: boolean }) => ({
    name: s.name,
    templateKey: s.templateKey,
    performsSurgery: s.performsSurgery,
    status: s.active ? "Active" : "Inactive",
  });

  let name: string;
  let savedId: number | null;
  if (id) {
    const updated = await db.transaction(async (tx) => {
      const before = await tx.select().from(specialty).where(eq(specialty.id, id)).for("update").then(first);
      if (!before) return null;
      await tx.update(specialty).set({ templateKey, performsSurgery, active }).where(eq(specialty.id, id));
      await recordMasterChange(tx, me.id, source, {
        entity: "specialty",
        entityId: id,
        created: false,
        summary: `Changed specialty ${before.name}`,
        changes: changedFields(view(before), view({ name: before.name, templateKey, performsSurgery, active }), SPECIALTY_LABELS),
      });
      return before.name;
    });
    if (updated === null) done("/masters/specialties", null);
    name = updated;
    savedId = id;
  } else {
    name = str(formData, "name").replace(/\s+/g, " ");
    if (!name) done("/masters/specialties", null);

    const clash = await db
        .select({ name: specialty.name })
        .from(specialty)
        .where(sql`lower(${specialty.name}) = lower(${name})`)
        .then(first);
    let duplicate = !!clash;
    savedId = null;
    if (!duplicate) {
      const values = { name, templateKey, performsSurgery, active };
      try {
        savedId = await db.transaction(async (tx) => {
          const inserted = (await tx.insert(specialty).values(values).returning({ id: specialty.id }).then(one)).id;
          await recordMasterChange(tx, me.id, source, {
            entity: "specialty",
            entityId: inserted,
            created: true,
            summary: `Added specialty ${name}`,
            changes: changedFields(null, view(values), SPECIALTY_LABELS),
          });
          return inserted;
        });
      } catch (e) {
        // Added by someone else between the check and the insert.
        if (!isUniqueViolation(e)) throw e;
        duplicate = true;
      }
    }
    if (duplicate) {
      await flash(`A specialty named "${clash?.name ?? name}" already exists.`, "error");
      redirect(back);
    }
  }

  revalidatePath("/masters/consultants");
  revalidatePath("/calendar");
  revalidatePath("/opd");

  const filed = active
    ? 0
    : ((await db
        .select({ n: sql<number>`count(*)::int` })
        .from(consultant)
        // Filed under it as their primary, or practising it as an additional specialty (0020).
        .where(
          or(
            eq(consultant.department, name),
            sql`exists (select 1 from ${consultantSpecialty} cs join ${specialty} sp on sp.id = cs.specialty_id
                        where cs.consultant_id = ${consultant.id} and cs.active and sp.name = ${name})`
          )
        )
        .then(first))?.n ?? 0);
  if (filed > 0) {
    await flash(
      `${name} saved as inactive. ${filed} ${filed === 1 ? "consultant is" : "consultants are"} still filed under it; it is no longer offered for booking.`,
      "warning"
    );
  } else {
    await flash("Specialty saved.");
  }
  done("/masters/specialties", savedId);
}

/* ── Specialty fields ────────────────────────────────────────────────────── */

/**
 * Read-modify-write of one specialty's field list, under a row lock so two
 * administrators editing the same specialty never overwrite each other's
 * changes. `change` returns the new list, or a refusal for the administrator.
 * Returns the specialty's name, or the refusal; nothing is written on a refusal.
 * The change's security event is written in the same transaction: `key` is the
 * field saved or moved, null for a field being added. `sent`: the form's
 * one-time token, claimed under the lock once the change is accepted, so the
 * same form sent twice changes the list once (AlreadySubmitted otherwise).
 */
async function changeSpecialtyFields(
  specialtyId: number,
  key: string | null,
  audit: { actorId: number; source: RequestSource },
  change: (fields: SpecialtyField[]) => { fields: SpecialtyField[] } | { error: string },
  sent: Submission = null
): Promise<{ name: string } | { error: string }> {
  return await db.transaction(async (tx) => {
    const row = await tx
        .select({ name: specialty.name, templateFields: specialty.templateFields })
        .from(specialty)
        .where(eq(specialty.id, specialtyId))
        .for("update")
        .then(first);
    if (!row) return { error: "That specialty is not in the master." };
    const before = parseSpecialtyFields(row.templateFields);
    const result = change(before);
    if ("error" in result) return result;
    await claimSubmission(tx, sent);
    const written = await tx
        .update(specialty)
        .set({ templateFields: result.fields })
        .where(eq(specialty.id, specialtyId))
        .returning({ id: specialty.id });
    // The row is locked, so it cannot have gone; roll back rather than guess.
    if (written.length !== 1) throw new Error(`Specialty ${specialtyId}: field list not written`);
    const event = specialtyFieldEvent(before, result.fields, row.name, key);
    if (event) {
      await recordMasterChange(tx, audit.actorId, audit.source, { entity: "specialty_field", entityId: specialtyId, ...event });
    }
    return { name: row.name };
  });
}

/**
 * Add a clinical field to a specialty's notes, or change one: its label, its
 * unit (number) or options (list), whether it is required, and whether it is
 * active. A field is never deleted and its key and type never change, so the
 * notes already written with it keep their meaning; each of them also holds a
 * snapshot of the definitions it was written with.
 */
export async function saveSpecialtyField(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const specialtyId = Number(str(formData, "specialtyId"));
  if (!Number.isInteger(specialtyId) || specialtyId <= 0) done("/masters/specialties", null);
  const key = str(formData, "key");
  const list = `/masters/specialties?edit=${specialtyId}`;
  const back = key ? `${list}&field=${encodeURIComponent(key)}` : list;

  const draft = {
    label: str(formData, "label"),
    unit: str(formData, "unit"),
    optionsText: String(formData.get("options") ?? ""),
    required: str(formData, "required") === "on",
    // Anything but an explicit "inactive" keeps the field active.
    active: str(formData, "active") !== "inactive",
  };
  const type = str(formData, "type");

  const audit = { actorId: me.id, source: await requestSource() };
  const result = await changeSpecialtyFields(specialtyId, key || null, audit, (fields) => {
    if (key) {
      const r = updateSpecialtyField(fields, key, draft);
      return r.ok ? { fields: r.fields } : { error: r.error };
    }
    if (!(SPECIALTY_FIELD_TYPES as readonly string[]).includes(type)) return { error: "Choose the field's type." };
    const r = addSpecialtyField(fields, { ...draft, type: type as SpecialtyFieldType });
    return r.ok ? { fields: r.fields } : { error: r.error };
  });
  if ("error" in result) {
    await flash(result.error, "error");
    redirect(back);
  }

  // Note forms read the fields on every render; nothing else caches them.
  revalidatePath("/masters/specialties");
  await flash(key ? "Field saved." : `Field added to ${result.name} notes.`);
  redirect(list);
}

/**
 * Move a specialty field one place up or down in its notes. The same move
 * form sent twice moves the field one place, not two (@/lib/submission).
 */
export async function moveSpecialtyField(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const specialtyId = Number(str(formData, "specialtyId"));
  if (!Number.isInteger(specialtyId) || specialtyId <= 0) done("/masters/specialties", null);
  const key = str(formData, "key");
  const direction = str(formData, "direction") === "up" ? "up" : "down";
  const list = `/masters/specialties?edit=${specialtyId}`;
  const sent = submissionOf(formData, "moveSpecialtyField", me.id);

  const audit = { actorId: me.id, source: await requestSource() };
  const result = await sentOnce(list, () =>
    changeSpecialtyFields(
      specialtyId,
      key,
      audit,
      (fields) => {
        const next = moveField(fields, key, direction);
        return next ? { fields: next } : { error: "That field cannot move further." };
      },
      sent
    )
  );
  if ("error" in result) {
    await flash(result.error, "error");
    redirect(list);
  }

  revalidatePath("/masters/specialties");
  await flash("Field order saved.");
  redirect(list);
}

/* ════════════════════════════════════════════════════════════════════════════
 * DRUG FORMULARY
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * A formulary item. Its rate, reorder level and schedule can always be
 * corrected. What it IS (name, form, strength) can be corrected only while
 * nothing uses it: once a prescription line names it (prescribed or chosen at
 * the counter), a batch of it has been received, or a ward has indented it,
 * the save is refused and a different product is added as a new item. A line
 * is dispensed as its item, so an item renamed in place would issue a product
 * nobody prescribed (HMIS-002).
 *
 * The check and the write share one transaction holding the item's row FOR
 * UPDATE; prescribing and choosing a stock item read the row FOR SHARE in
 * theirs, so a line cannot be written against the old identity while it is
 * being changed.
 *
 * The form is one of DRUG_FORMS, the list the screen offers (DG-06): any other
 * value, which only a crafted post can send, is refused like a missing one and
 * nothing is written.
 */
export async function saveDrug(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const values = {
    name: str(formData, "name"),
    form: str(formData, "form"),
    strength: nullable(formData, "strength"),
    unitRate: int(formData, "unitRate"),
    reorderLevel: int(formData, "reorderLevel"),
    scheduleClass: nullable(formData, "scheduleClass"),
  };
  if (!values.name || !isDrugForm(values.form)) done("/masters/drugs", null);
  const terms = { unitRate: values.unitRate, reorderLevel: values.reorderLevel, scheduleClass: values.scheduleClass };
  const source = await requestSource();

  let savedId: number | null = null;
  if (id) {
    const outcome = await db.transaction(async (tx): Promise<"saved" | "missing" | "in-use"> => {
      const current = await tx.select().from(drug).where(eq(drug.id, id)).for("update").then(first);
      if (!current) return "missing";
      const recordChange = (after: Record<string, unknown>) =>
        recordMasterChange(tx, me.id, source, {
          entity: "drug",
          entityId: id,
          created: false,
          summary: `Changed drug ${current.name}${current.strength ? ` ${current.strength}` : ""}`,
          changes: changedFields(current, after, DRUG_LABELS),
        });
      const sameItem =
        current.name.trim() === values.name &&
        current.form.trim() === values.form &&
        (current.strength?.trim() || null) === values.strength;
      // Nothing about what the item is changes: its identity columns are not rewritten at all.
      if (sameItem) {
        await tx.update(drug).set(terms).where(eq(drug.id, id));
        await recordChange({ ...current, ...terms });
        return "saved";
      }
      const usedOnLine = await tx
        .select({ id: prescription.id })
        .from(prescription)
        .where(or(eq(prescription.drugId, id), eq(prescription.mappedDrugId, id)))
        .limit(1)
        .then(first);
      const received = await tx.select({ id: drugBatch.id }).from(drugBatch).where(eq(drugBatch.drugId, id)).limit(1).then(first);
      const indented = await tx.select({ id: wardIndent.id }).from(wardIndent).where(eq(wardIndent.drugId, id)).limit(1).then(first);
      if (usedOnLine || received || indented) return "in-use";
      await tx.update(drug).set(values).where(eq(drug.id, id));
      await recordChange(values);
      return "saved";
    });
    if (outcome === "in-use") {
      await flash(
        "This item is already on prescriptions, stock or indents, so its name, form and strength cannot change. Add the new product as a new item. Nothing was saved.",
        "error"
      );
      redirect(`/masters/drugs?edit=${id}`);
    }
    if (outcome === "missing") done("/masters/drugs", null);
    savedId = id;
  } else {
    // A new item: the same form sent twice adds it once.
    const sent = submissionOf(formData, "saveDrug", me.id);
    savedId = await sentOnce("/masters/drugs", () => db.transaction(async (tx) => {
      await claimSubmission(tx, sent);
      const inserted = (await tx.insert(drug).values(values).returning({ id: drug.id }).then(one)).id;
      await recordMasterChange(tx, me.id, source, {
        entity: "drug",
        entityId: inserted,
        created: true,
        summary: `Added drug ${values.name}${values.strength ? ` ${values.strength}` : ""}`,
        changes: changedFields(null, values, DRUG_LABELS),
      });
      return inserted;
    }));
  }

  revalidatePath("/pharmacy");
  revalidatePath("/pharmacy/stock");
  await flash("Drug saved.");
  done("/masters/drugs", savedId);
}

/* ════════════════════════════════════════════════════════════════════════════
 * PAYERS
 * ════════════════════════════════════════════════════════════════════════════ */

const PAYER_TYPES = ["cash", "tpa", "corporate"] as const;

/**
 * A payer and the two numbers that decide every bill split it touches: the
 * patient's co-pay percentage, and the nightly room rate the payer will bear
 * before the excess becomes a patient-borne differential.
 */
export async function savePayer(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const raw = str(formData, "type");
  const type = (PAYER_TYPES as readonly string[]).includes(raw)
    ? (raw as Payer["type"])
    : "cash";

  const values = {
    name: str(formData, "name"),
    type,
    copayPercent: Math.min(100, int(formData, "copayPercent")),
    coveredRoomRate: int(formData, "coveredRoomRate"),
  };
  if (!values.name) done("/masters/payers", null);

  const source = await requestSource();
  const sent = submissionOf(formData, "savePayer", me.id);
  const savedId = await sentOnce("/masters/payers", () => db.transaction(async (tx) => {
    const before = id ? await tx.select().from(payer).where(eq(payer.id, id)).for("update").then(first) : undefined;
    if (id && !before) return id;
    // A new payer: the same form sent twice adds it once.
    if (!id) await claimSubmission(tx, sent);
    const saved = id
      ? ((await tx.update(payer).set(values).where(eq(payer.id, id))), id)
      : (await tx.insert(payer).values(values).returning({ id: payer.id }).then(one)).id;
    await recordMasterChange(tx, me.id, source, {
      entity: "payer",
      entityId: saved,
      created: !id,
      summary: `${id ? "Changed" : "Added"} payer ${values.name}`,
      changes: changedFields(before ?? null, values, PAYER_LABELS),
    });
    return saved;
  }));

  revalidatePath("/billing");
  revalidatePath("/insurance");
  await flash("Payer saved.");
  done("/masters/payers", savedId);
}

/* ════════════════════════════════════════════════════════════════════════════
 * ICD-10 CODES
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * `icd_code.code` is unique in the schema, so a re-keyed code would throw and
 * take the screen down with it. Caught and reported as a line on the form
 * rather than an error page — this is the one place a master can refuse a save.
 */
export async function saveIcdCode(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const values = {
    code: str(formData, "code").toUpperCase(),
    title: str(formData, "title"),
    chapter: str(formData, "chapter"),
  };
  if (!values.code || !values.title) done("/masters/icd", null);

  const source = await requestSource();
  let savedId: number | null = null;
  try {
    // A clash rolls back the change and its event together.
    savedId = await db.transaction(async (tx) => {
      const before = id ? await tx.select().from(icdCode).where(eq(icdCode.id, id)).for("update").then(first) : undefined;
      if (id && !before) return id;
      const saved = id
        ? ((await tx.update(icdCode).set(values).where(eq(icdCode.id, id))), id)
        : (await tx.insert(icdCode).values(values).returning({ id: icdCode.id }).then(one)).id;
      await recordMasterChange(tx, me.id, source, {
        entity: "icd_code",
        entityId: saved,
        created: !id,
        summary: `${id ? "Changed" : "Added"} ICD-10 code ${values.code}`,
        changes: changedFields(before ?? null, values, ICD_LABELS),
      });
      return saved;
    });
  } catch {
    revalidatePath("/masters/icd");
    redirect(`/masters/icd?clash=${encodeURIComponent(values.code)}`);
  }

  revalidatePath("/mrd");
  await flash("ICD-10 code saved.");
  done("/masters/icd", savedId);
}

/* ════════════════════════════════════════════════════════════════════════════
 * USERS
 * ════════════════════════════════════════════════════════════════════════════ */

const ROLES = [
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
  "refractionist",
  "staff",
] as const;

function isRole(value: string): value is AppUser["role"] {
  return (ROLES as readonly string[]).includes(value);
}

/**
 * A login: name, role (which also decides what the user may open), username,
 * and for a doctor the consultant their consultations are attributed to. A new
 * password is set only when one is typed; leaving it blank keeps the current one.
 *
 * Disabling a login (status "disabled") keeps the row, since records point at
 * it, but it can no longer sign in and its open sessions are deleted.
 *
 * The hospital always keeps an active administrator. When the login being saved
 * is an active administrator now and would not be one afterwards (its role
 * changed, or disabled), the save is refused if it is your own account or if no
 * other active administrator would remain. That check and the write share one
 * transaction holding every active administrator row (SELECT ... FOR UPDATE, in
 * id order), and nothing is written (a new login included) unless the acting
 * administrator is still one of those rows. So two administrators demoting each
 * other at the same moment cannot both succeed, however many administrators
 * there are: the second waits, then finds it is no longer an administrator and
 * is refused. A role value that is not one of the roles is refused, not guessed.
 *
 * The username is checked again under that lock, so of two saves of the same
 * new login sent at once (NEW-006) the second is told the username is taken,
 * as it would be from the form, rather than failing on the unique constraint.
 *
 * A password the administrator sets (on a new login, or a reset) is one they
 * know, so the user must replace it at their next password sign-in
 * (must_change_password, HMIS-018/150). Not for the administrator's own login.
 * It also clears the sign-in lock on the username (GAP-091), in the same
 * transaction, so a locked-out user can sign in with it straight away.
 *
 * Each kind of change is one security event (HMIS-019), written in the same
 * transaction: created, details, role, disabled or enabled, password set. The
 * events never hold the password.
 */
export async function saveUser(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const back = id ? `/masters/users?edit=${id}` : "/masters/users";
  // Locked on the public demo (@/lib/public-demo): a login disabled, demoted or
  // given a password would take the one-click profiles away from every visitor.
  await refuseOnPublicDemo(me, "saveUser", back);
  const rawRole = str(formData, "role");
  if (!isRole(rawRole)) {
    await flash("Choose a role from the list. Nothing was saved.", "error");
    redirect(back);
  }
  const role = rawRole;

  const linked = Number(str(formData, "consultantId"));
  const consultantId =
    role === "doctor" && Number.isInteger(linked) && linked > 0 ? linked : null;

  const username = str(formData, "username").toLowerCase();
  const password = String(formData.get("password") ?? "");

  // Anything but an explicit "disabled" keeps the login enabled.
  const active = str(formData, "active") !== "disabled";

  const values = { name: str(formData, "name"), role, consultantId, username, active };
  if (!values.name) done("/masters/users", null);
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    await flash("Username: 3 to 32 characters, lower-case letters, numbers, dot, dash or underscore.", "error");
    redirect(back);
  }
  // A new login's form carries a one-time token: sent twice, it adds the login once.
  const sent = id ? null : submissionOf(formData, "saveUser", me.id);
  const clash = await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.username, username)).then(first);
  if (clash && clash.id !== id) {
    // Taken by this very form, sent a moment ago.
    if (await alreadySubmitted(sent)) await alreadySent("/masters/users");
    await flash(`The username "${username}" is already taken.`, "error");
    redirect(back);
  }
  if (password || !id) {
    const problem = passwordProblem(password, { username, name: values.name });
    if (problem) {
      await flash(`Password not accepted. ${problem}`, "error");
      redirect(back);
    }
  }
  if (id && id === me.id && !active) {
    await flash("You cannot disable your own account.", "error");
    redirect(back);
  }
  const ownAccount = !!id && id === me.id;
  const withPassword = password
    ? { ...values, passwordHash: await hashPassword(password), mustChangePassword: !ownAccount }
    : values;
  const source = await requestSource();

  // The checks and the write share one transaction holding every active
  // administrator row. The acting administrator must still be one of them once
  // the lock is held: one demoted or disabled while this save waited writes
  // nothing. Otherwise two administrators demoting each other could both
  // succeed whenever a third remains, and a stale form could put a login that
  // was just demoted back to Administrator.
  const outcome = await sentOnce("/masters/users", () => db.transaction(async (tx) => {
    // Every active administrator, locked until this save commits.
    const admins = await tx
        .select({ id: appUser.id })
        .from(appUser)
        .where(and(eq(appUser.role, "admin"), eq(appUser.active, true)))
        .orderBy(asc(appUser.id))
        .for("update");
    if (!admins.some((a) => a.id === me.id)) return { kind: "not-admin" as const };

    // The username, read again once the lock is held: every save waits on it,
    // so a login another save created a moment ago is seen here (NEW-006).
    const owner = await tx
        .select({ id: appUser.id })
        .from(appUser)
        .where(and(eq(appUser.username, username), id ? ne(appUser.id, id) : undefined))
        .then(first);
    if (owner) return { kind: "taken" as const };

    // The login as the Audit Log shows it (the linked consultant by name).
    const consultantName = async (cid: number | null) =>
      cid ? ((await tx.select({ name: consultant.name }).from(consultant).where(eq(consultant.id, cid)).then(first))?.name ?? null) : null;
    const after = { name: values.name, username, role, active, consultant: await consultantName(consultantId) };
    // A password the administrator sets lets the login in again: it clears
    // the sign-in lock on the username (and on the one it had before, when the
    // same save renames it), and the event says so when it was locked (GAP-091).
    const clearLock = async (usernames: (string | null)[]) =>
      password ? (await clearFailuresIn(tx, usernames.filter((u): u is string => !!u), new Date())).wasLocked : false;
    const record = async (targetId: number, before: Parameters<typeof loginSaveEvents>[0], signInLockCleared: boolean) => {
      const events = loginSaveEvents(before, after, {
        passwordSet: !!password,
        ownAccount,
        roleLabel: (r) => ROLE_LABEL[r] ?? r,
        signInLockCleared,
      });
      for (const e of events) {
        await recordSecurityEvent(tx, { ...e, actorId: me.id, targetUserId: targetId, source });
      }
    };

    if (!id) {
      // A new login: the same form sent twice adds it once.
      await claimSubmission(tx, sent);
      const inserted = await tx.insert(appUser).values(withPassword).returning({ id: appUser.id });
      const newId = inserted[0]?.id ?? null;
      if (newId) await record(newId, null, await clearLock([username]));
      return { kind: "saved" as const, savedId: newId };
    }
    const isAdminNow = admins.some((a) => a.id === id);
    const staysAdmin = role === "admin" && active;
    if (isAdminNow && !staysAdmin) {
      const othersRemain = admins.some((a) => a.id !== id);
      if (!othersRemain) return { kind: "last-admin" as const };
      if (id === me.id) return { kind: "own-role" as const };
    }
    // The login as it was, locked so the recorded "from" values are the ones replaced.
    const current = await tx.select().from(appUser).where(eq(appUser.id, id)).for("update").then(first);
    if (!current) return { kind: "missing" as const };
    const updated = await tx
        .update(appUser)
        .set(withPassword)
        .where(eq(appUser.id, id))
        .returning({ id: appUser.id });
    if (updated.length !== 1) return { kind: "missing" as const };
    await record(
      id,
      {
        name: current.name,
        username: current.username,
        role: current.role,
        active: current.active,
        consultant: await consultantName(current.consultantId),
      },
      await clearLock([current.username, username])
    );
    return { kind: "saved" as const, savedId: id };
  })).catch((e: unknown) => {
    // The unique username refused it anyway (a writer that does not take the
    // administrators' lock): the same refusal, nothing written.
    if (usernameTaken(e)) return { kind: "taken" as const };
    throw e;
  });
  if (outcome.kind === "taken") {
    // Two forms taking the same username at the same moment: the second waited
    // on the administrators' lock and found it taken. Taken by this very form,
    // sent at the same moment: "Already recorded" (@/lib/submission).
    if (await alreadySubmitted(sent)) await alreadySent("/masters/users");
    await flash(`The username "${username}" is already taken.`, "error");
    redirect(back);
  }
  if (outcome.kind === "not-admin") {
    // Their landing screen: the users master is no longer theirs to open.
    await flash("Your administrator access changed. Nothing was saved.", "error");
    redirect("/");
  }
  if (outcome.kind === "last-admin") {
    await flash(
      id === me.id
        ? "You are the only active administrator, so your role cannot be changed. Add another administrator first."
        : "This is the last active administrator, so it must stay an active Administrator. Enable or add another administrator first.",
      "error"
    );
    redirect(back);
  }
  if (outcome.kind === "own-role") {
    await flash("You cannot change your own role. Another administrator can change it.", "error");
    redirect(back);
  }
  if (outcome.kind === "missing") {
    await flash("That user no longer exists. Nothing was saved.", "error");
    redirect("/masters/users");
  }
  const savedId = outcome.savedId;

  // A password reset by the administrator signs that user out everywhere (the
  // usual reason for a reset is that someone else may know the old one). The
  // administrator's own current session is kept if they reset their own.
  if (id && password) {
    const current = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
    await db.delete(session).where(and(eq(session.userId, id), ne(session.id, current)));
  }
  // A disabled login is signed out everywhere (getCurrentUser already refuses
  // its sessions; this removes them). Never the current admin: refused above.
  if (id && !active) await db.delete(session).where(eq(session.userId, id));

  // The role switcher in the header lists every active user.
  revalidatePath("/", "layout");
  await flash(active ? "User saved." : "User saved. The account is disabled and signed out everywhere.");
  done("/masters/users", savedId);
}

/**
 * Clear a login's sign-in lock (GAP-091): after too many unsuccessful
 * password attempts a username is refused for 15 minutes; the administrator
 * can let the user back in before then without changing the password. The
 * clear and its security event share one transaction, under the same lock on
 * the username that sign-in counts under. A login that is not locked (the
 * window has passed, or the form was sent twice) is left alone and nothing is
 * recorded: its failures are counted under that lock first, and none of them
 * is cleared, so a clear can never quietly reset a count still short of the
 * lock.
 */
export async function clearSignInLock(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  await refuseOnPublicDemo(me, "clearSignInLock", "/masters/users");
  const id = idOf(formData);
  if (!id) redirect("/masters/users");
  const source = await requestSource();
  const outcome = await db.transaction(async (tx) => {
    const login = await tx
      .select({ id: appUser.id, name: appUser.name, username: appUser.username })
      .from(appUser)
      .where(eq(appUser.id, id))
      .then(first);
    if (!login?.username) return { kind: "missing" as const };
    // Counted under the username's lock, before anything is deleted: a login
    // that is not locked keeps its failures as they are.
    const now = new Date();
    await lockUsername(tx, login.username);
    if (!isLocked(await recentFailureCount(tx, login.username, now))) return { kind: "not-locked" as const, name: login.name };
    const { failures } = await clearFailuresIn(tx, [login.username], now);
    await recordSecurityEvent(tx, {
      action: "user.sign_in_lock_cleared",
      actorId: me.id,
      targetUserId: login.id,
      summary: `Cleared the sign-in lock on ${login.name} (${login.username}) after ${failures} unsuccessful attempts`,
      changes: [{ field: "Sign-in lock", from: `Locked (${failures} unsuccessful attempts in ${FAILURE_WINDOW_MS / 60_000} minutes)`, to: "Cleared" }],
      source,
    });
    return { kind: "cleared" as const, name: login.name };
  });
  if (outcome.kind === "missing") {
    await flash("That login has no username to sign in with. Nothing was changed.", "error");
    redirect("/masters/users");
  }
  revalidatePath("/masters/users");
  if (outcome.kind === "not-locked") {
    await flash(`${outcome.name} is not locked out of sign-in. Nothing was changed.`, "info");
    redirect("/masters/users");
  }
  await flash(`Sign-in lock cleared. ${outcome.name} can sign in again now.`);
  redirect("/masters/users");
}

/**
 * Security settings. Demo mode on: one-click profiles and the role switcher.
 * Off: every sign-in needs a username and password, and one-click sign-in is
 * refused on the server.
 *
 * A change is a security event (HMIS-019), written in the same transaction; a
 * save that keeps the current mode records nothing.
 *
 * Demo mode goes off only while an active administrator has a password
 * (HMIS-018): otherwise nobody could sign in to switch it back once the
 * one-click session ends. Refused with the logins to set first.
 *
 * Switching it off ends every one-click session (GAP-088), the administrator's
 * own included, in the same transaction as the setting, and the event counts
 * them: once passwords are required, nobody stays signed in without one. A
 * save that keeps it off also ends any one-click session still open (one from
 * before this rule), and then records that; otherwise it records nothing.
 */
export async function saveSecurity(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  // Locked on the public demo (@/lib/public-demo): demo mode off would sign
  // every visitor out and leave nobody able to sign in.
  await refuseOnPublicDemo(me, "saveSecurity", "/masters/security");
  const demoMode = String(formData.get("demoMode")) === "on";
  const source = await requestSource();
  const thisSession = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  let endedOwn = false;
  const refused = await db.transaction(async (tx) => {
    const before = await tx.select({ id: hospitalProfile.id, demoMode: hospitalProfile.demoMode }).from(hospitalProfile).for("update");
    const was = before[0]?.demoMode;
    if (!demoMode && was !== false) {
      // Passwords required only while an administrator can still sign in with
      // one: the active administrator rows stay locked until this commits.
      const admins = await tx
          .select({ name: appUser.name, username: appUser.username, passwordHash: appUser.passwordHash })
          .from(appUser)
          .where(and(eq(appUser.role, "admin"), eq(appUser.active, true)))
          .orderBy(asc(appUser.id))
          .for("update");
      const problem = passwordsRequiredProblem(
        admins.map((a) => ({ name: a.name, username: a.username, hasPassword: !!a.passwordHash }))
      );
      if (problem) return problem;
    }
    await tx.update(hospitalProfile).set({ demoMode });
    // Passwords required: no session started without one stays open.
    const ended = demoMode
      ? []
      : await tx.delete(session).where(eq(session.method, "one_click")).returning({ id: session.id });
    endedOwn = ended.some((s) => s.id === thisSession);
    const endedNote =
      ended.length === 0
        ? null
        : `${ended.length} one-click session${ended.length === 1 ? " was" : "s were"} signed out${endedOwn ? ", including the administrator's own" : ""}`;
    const changed = before.length > 0 && was !== demoMode;
    if (changed || endedNote) {
      const label = (on: boolean) => (on ? "Demo mode (one-click sign-in)" : "Passwords required");
      await recordSecurityEvent(tx, {
        action: "security.demo_mode",
        actorId: me.id,
        summary: demoMode
          ? "Switched demo mode on: one-click sign-in and the role switcher are available"
          : `${changed ? "Switched demo mode off" : "Demo mode stays off"}: every sign-in needs a username and password${endedNote ? `; ${endedNote}` : ""}`,
        changes: [
          ...(changed ? [{ field: "Sign-in mode", from: label(was ?? false), to: label(demoMode) }] : []),
          ...(demoMode ? [] : [{ field: "One-click sessions ended", from: null, to: String(ended.length) }]),
        ],
        source,
      });
    }
    return null;
  });
  if (refused) {
    await flash(refused, "error");
    redirect("/masters/security");
  }
  revalidatePath("/", "layout");
  if (endedOwn) {
    // This browser's one-click session was one of them: sign in with a password.
    (await cookies()).delete(SESSION_COOKIE);
    await flash("Demo mode is off: passwords are required to sign in. Every one-click session was signed out, yours included.", "success");
    redirect("/login");
  }
  await flash(
    demoMode ? "Demo mode is on: one-click sign-in is available." : "Demo mode is off: passwords are required to sign in.",
    demoMode ? "info" : "success"
  );
  redirect("/masters/security");
}
