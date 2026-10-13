"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNull, ne, notExists, or, sql } from "drizzle-orm";
import {
  bed,
  bedOccupancy,
  consultant,
  db,
  drug,
  hospitalProfile,
  icdCode,
  appUser,
  payer,
  service,
  session,
  specialty,
  ward,
  type AppUser,
  type Payer, first, one } from "@/lib/db";
import { flash } from "@/lib/flash";
import { authorize, SESSION_COOKIE } from "@/lib/auth";
import { hashPassword, passwordProblem } from "@/lib/passwords";
import { getSpecialty } from "@/lib/specialties";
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
 */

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
  await authorize(["admin"]);
  const values = {
    name: str(formData, "name"),
    address: str(formData, "address"),
    phone: str(formData, "phone"),
    email: str(formData, "email"),
    logoUrl: nullable(formData, "logoUrl"),
    regNo: str(formData, "regNo"),
    gstin: str(formData, "gstin"),
  };

  const existing = await db.select({ id: hospitalProfile.id }).from(hospitalProfile).then(first);
  if (existing) {
    await db.update(hospitalProfile).set(values).where(eq(hospitalProfile.id, existing.id));
  } else {
    await db.insert(hospitalProfile).values(values);
  }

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
  await authorize(["admin"]);
  const id = idOf(formData);
  const values = {
    name: str(formData, "name"),
    category: str(formData, "category"),
    rate: int(formData, "rate"),
  };
  if (!values.name || !values.category) done("/masters/services", null);

  const savedId = id
    ? ((await db.update(service).set(values).where(eq(service.id, id))), id)
    : ((await db.insert(service).values(values).returning({ id: service.id }).then(one))!?.id ?? null);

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
  await authorize(["admin"]);
  const id = idOf(formData);
  const values = {
    name: str(formData, "name"),
    roomType: str(formData, "roomType"),
    dailyRate: int(formData, "dailyRate"),
  };
  if (!values.name || !values.roomType) done("/masters/wards", null);

  const savedId = id
    ? ((await db.update(ward).set(values).where(eq(ward.id, id))), id)
    : ((await db.insert(ward).values(values).returning({ id: ward.id }).then(one))!?.id ?? null);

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
  await authorize(["admin"]);
  const id = idOf(formData);
  const bedNumber = str(formData, "bedNumber");
  const wardId = Number(str(formData, "wardId"));
  const hasWard = Number.isInteger(wardId) && wardId > 0;

  if (!bedNumber) done("/masters/beds", null);

  let savedId: number | null = null;
  let wardKept = false;
  if (id) {
    const moved = hasWard
      ? await db.update(bed)
              .set({ bedNumber, wardId })
              .where(
                and(
                  eq(bed.id, id),
                  or(
                    eq(bed.wardId, wardId),
                    and(
                      ne(bed.status, "occupied"),
                      notExists(
                        db.select({ id: bedOccupancy.id })
                          .from(bedOccupancy)
                          .where(and(eq(bedOccupancy.bedId, id), isNull(bedOccupancy.toTs)))
                      )
                    )
                  )
                )
              )
      : null;
    if (!moved || moved.rowCount === 0) {
      const renamed = await db.update(bed).set({ bedNumber }).where(eq(bed.id, id));
      wardKept = !!moved && renamed.rowCount === 1;
    }
    savedId = id;
  } else if (hasWard) {
    savedId = (await db.insert(bed).values({ bedNumber, wardId, status: "vacant" }).returning({ id: bed.id }).then(one))!?.id ?? null;
  }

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
  await authorize(["admin"]);
  const id = idOf(formData);
  const values = {
    name: str(formData, "name"),
    qualification: str(formData, "qualification"),
    regNo: str(formData, "regNo"),
    department: str(formData, "department"),
    photoUrl: nullable(formData, "photoUrl"),
  };
  if (!values.name || !values.department) done("/masters/consultants", null);

  // The department is a specialty from the master. An active one, unless an
  // edit keeps the consultant where they already are.
  const current = id
    ? await db.select({ department: consultant.department }).from(consultant).where(eq(consultant.id, id)).then(first)
    : undefined;
  if (current?.department !== values.department && !(await getSpecialty(values.department))?.active) {
    await flash("Choose an active specialty for this consultant.", "error");
    redirect(id ? `/masters/consultants?edit=${id}` : "/masters/consultants");
  }

  const savedId = id
    ? ((await db.update(consultant).set(values).where(eq(consultant.id, id))), id)
    : ((await db.insert(consultant).values(values).returning({ id: consultant.id }).then(one))!?.id ?? null);

  revalidatePath("/opd");
  revalidatePath("/appointments");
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
  await authorize(["admin"]);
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

  let name: string;
  let savedId: number | null;
  if (id) {
    const updated = await db
        .update(specialty)
        .set({ templateKey, performsSurgery, active })
        .where(eq(specialty.id, id))
        .returning({ name: specialty.name });
    if (updated.length === 0) done("/masters/specialties", null);
    name = updated[0].name;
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
      try {
        savedId = (await db
            .insert(specialty)
            .values({ name, templateKey, performsSurgery, active })
            .returning({ id: specialty.id })
            .then(one)).id;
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
  revalidatePath("/appointments");
  revalidatePath("/opd");

  const filed = active
    ? 0
    : ((await db
        .select({ n: sql<number>`count(*)::int` })
        .from(consultant)
        .where(eq(consultant.department, name))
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
 */
async function changeSpecialtyFields(
  specialtyId: number,
  change: (fields: SpecialtyField[]) => { fields: SpecialtyField[] } | { error: string }
): Promise<{ name: string } | { error: string }> {
  return await db.transaction(async (tx) => {
    const row = await tx
        .select({ name: specialty.name, templateFields: specialty.templateFields })
        .from(specialty)
        .where(eq(specialty.id, specialtyId))
        .for("update")
        .then(first);
    if (!row) return { error: "That specialty is not in the master." };
    const result = change(parseSpecialtyFields(row.templateFields));
    if ("error" in result) return result;
    const written = await tx
        .update(specialty)
        .set({ templateFields: result.fields })
        .where(eq(specialty.id, specialtyId))
        .returning({ id: specialty.id });
    // The row is locked, so it cannot have gone; roll back rather than guess.
    if (written.length !== 1) throw new Error(`Specialty ${specialtyId}: field list not written`);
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
  await authorize(["admin"]);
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

  const result = await changeSpecialtyFields(specialtyId, (fields) => {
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

/** Move a specialty field one place up or down in its notes. */
export async function moveSpecialtyField(formData: FormData): Promise<void> {
  await authorize(["admin"]);
  const specialtyId = Number(str(formData, "specialtyId"));
  if (!Number.isInteger(specialtyId) || specialtyId <= 0) done("/masters/specialties", null);
  const key = str(formData, "key");
  const direction = str(formData, "direction") === "up" ? "up" : "down";
  const list = `/masters/specialties?edit=${specialtyId}`;

  const result = await changeSpecialtyFields(specialtyId, (fields) => {
    const next = moveField(fields, key, direction);
    return next ? { fields: next } : { error: "That field cannot move further." };
  });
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

export async function saveDrug(formData: FormData): Promise<void> {
  await authorize(["admin"]);
  const id = idOf(formData);
  const values = {
    name: str(formData, "name"),
    form: str(formData, "form"),
    strength: nullable(formData, "strength"),
    unitRate: int(formData, "unitRate"),
    reorderLevel: int(formData, "reorderLevel"),
    scheduleClass: nullable(formData, "scheduleClass"),
  };
  if (!values.name || !values.form) done("/masters/drugs", null);

  const savedId = id
    ? ((await db.update(drug).set(values).where(eq(drug.id, id))), id)
    : ((await db.insert(drug).values(values).returning({ id: drug.id }).then(one))!?.id ?? null);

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
  await authorize(["admin"]);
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

  const savedId = id
    ? ((await db.update(payer).set(values).where(eq(payer.id, id))), id)
    : ((await db.insert(payer).values(values).returning({ id: payer.id }).then(one))!?.id ?? null);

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
  await authorize(["admin"]);
  const id = idOf(formData);
  const values = {
    code: str(formData, "code").toUpperCase(),
    title: str(formData, "title"),
    chapter: str(formData, "chapter"),
  };
  if (!values.code || !values.title) done("/masters/icd", null);

  let savedId: number | null = null;
  try {
    savedId = id
      ? ((await db.update(icdCode).set(values).where(eq(icdCode.id, id))), id)
      : ((await db.insert(icdCode).values(values).returning({ id: icdCode.id }).then(one))!?.id ?? null);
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
] as const;

/**
 * A login: name, role (which also decides what the user may open), username,
 * and for a doctor the consultant their consultations are attributed to. A new
 * password is set only when one is typed; leaving it blank keeps the current one.
 *
 * Disabling a login (status "disabled") keeps the row, since records point at
 * it, but it can no longer sign in and its open sessions are deleted. You cannot
 * disable your own account, nor the last active administrator.
 */
export async function saveUser(formData: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  const id = idOf(formData);
  const rawRole = str(formData, "role");
  const role = (ROLES as readonly string[]).includes(rawRole)
    ? (rawRole as AppUser["role"])
    : "front_desk";

  const linked = Number(str(formData, "consultantId"));
  const consultantId =
    role === "doctor" && Number.isInteger(linked) && linked > 0 ? linked : null;

  const username = str(formData, "username").toLowerCase();
  const password = String(formData.get("password") ?? "");
  const back = id ? `/masters/users?edit=${id}` : "/masters/users";

  // Anything but an explicit "disabled" keeps the login enabled.
  const active = str(formData, "active") !== "disabled";

  const values = { name: str(formData, "name"), role, consultantId, username, active };
  if (!values.name) done("/masters/users", null);
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    await flash("Username: 3 to 32 characters, lower-case letters, numbers, dot, dash or underscore.", "error");
    redirect(back);
  }
  const clash = await db.select({ id: appUser.id }).from(appUser).where(eq(appUser.username, username)).then(first);
  if (clash && clash.id !== id) {
    await flash(`The username "${username}" is already taken.`, "error");
    redirect(back);
  }
  if (password || !id) {
    const problem = passwordProblem(password);
    if (problem) {
      await flash(`Password not accepted. ${problem}`, "error");
      redirect(back);
    }
  }
  if (id && !active) {
    if (id === me.id) {
      await flash("You cannot disable your own account.", "error");
      redirect(back);
    }
    const otherAdmins = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(appUser)
        .where(and(eq(appUser.role, "admin"), eq(appUser.active, true), ne(appUser.id, id)))
        .then(first);
    const target = await db.select({ role: appUser.role }).from(appUser).where(eq(appUser.id, id)).then(first);
    if (target?.role === "admin" && (otherAdmins?.n ?? 0) === 0) {
      await flash("This is the last active administrator, so it cannot be disabled. Enable or add another administrator first.", "error");
      redirect(back);
    }
  }
  const withPassword = password ? { ...values, passwordHash: await hashPassword(password) } : values;

  const savedId = id
    ? ((await db.update(appUser).set(withPassword).where(eq(appUser.id, id))), id)
    : ((await db.insert(appUser).values(withPassword).returning({ id: appUser.id }).then(one))!?.id ?? null);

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
 * Security settings. Demo mode on: one-click profiles and the role switcher.
 * Off: every sign-in needs a username and password, and one-click sign-in is
 * refused on the server.
 */
export async function saveSecurity(formData: FormData): Promise<void> {
  await authorize(["admin"]);
  const demoMode = String(formData.get("demoMode")) === "on";
  await db.update(hospitalProfile).set({ demoMode });
  revalidatePath("/", "layout");
  await flash(
    demoMode ? "Demo mode is on: one-click sign-in is available." : "Demo mode is off: passwords are required to sign in.",
    demoMode ? "info" : "success"
  );
  redirect("/masters/security");
}
