"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { appUser, auditLog, db, department, first, moduleAccessGrant, one, staff } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { diffFields, type Change } from "@/lib/audit";
import { isUniqueViolation } from "@/lib/db/errors";
import { alreadySent, alreadySubmitted, claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { ROLE_LABEL } from "@/lib/role-labels";
import { ADMIN_MODULE_LABEL, grantRefusal, isAdminModule } from "@/lib/modules";
import { STAFF_STATUS_LABEL, isIsoDate, normaliseEmployeeNo, reportingLoop } from "@/lib/staff";
import { withParams } from "@/lib/scheduling";
import { headsRefusal, type HodCandidate } from "@/lib/hod-rules";

/**
 * The administration foundation (hospital feedback step 5a, owner approval
 * 18 Nov 2026, step 5 design note section 0): the department master, staff
 * records with their reporting lines, and the administrator's module access
 * grants.
 *
 * Who: the administrator only (`authorize(["admin"])`; ACTION_ROLES lists
 * these five as ["admin"], and none is clinical, so none is in
 * ADMIN_REFUSED). The fifth, saveDepartmentHeads (0033, owner 29 Nov 2026),
 * names each department's Head of Department and optional deputy.
 *
 * Nothing here is deleted. A department is made inactive, a staff member is
 * marked left with the date, a grant is revoked; each keeps its history.
 * Every create, change, grant and revocation writes its audit_log row
 * (entities "department", "staff", "module_access"; no patient) in the same
 * transaction as the change, as the clinical modules do.
 */

/** The transaction an action runs in. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

/** A positive integer id from the form, or null. */
function idOf(fd: FormData, key: string): number | null {
  const n = Number(str(fd, key));
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

/** Thrown inside a transaction to roll it back with a refusal to show. */
class Refused extends Error {}

async function audit(
  tx: Tx,
  userId: number,
  e: { entity: "department" | "staff" | "module_access"; entityId: number; action: "created" | "updated" | "granted" | "revoked"; summary: string; changes?: Change[] }
) {
  await tx.insert(auditLog).values({
    at: new Date(),
    userId,
    entity: e.entity,
    entityId: e.entityId,
    patientId: null,
    action: e.action,
    summary: e.summary,
    changes: e.changes ?? [],
    reason: null,
  });
}

/* ════════════════════════════════════════════════════════════════════════════
 * DEPARTMENTS (Masters)
 * ════════════════════════════════════════════════════════════════════════════ */

const DEPARTMENT_LABELS = { name: "Name", status: "Status" };

/**
 * Add a department or change one (its name, or active and inactive). The name
 * is unique whatever its case (department_name_lower_uniq). An inactive
 * department is no longer offered for new staff; its staff keep it.
 */
export async function saveDepartment(fd: FormData): Promise<void> {
  const me = await authorize(["admin"], "saveDepartment");
  const id = idOf(fd, "id");
  const back = id ? `/masters/departments?edit=${id}` : "/masters/departments";
  const name = str(fd, "name").replace(/\s+/g, " ");
  const active = str(fd, "active") !== "inactive";
  if (!name) {
    await flash("Give the department a name.", "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "saveDepartment", me.id);
  const view = (d: { name: string; active: boolean }) => ({ name: d.name, status: d.active ? "Active" : "Inactive" });

  type Outcome = { kind: "saved"; id: number } | { kind: "unchanged" } | { kind: "missing" } | { kind: "refused"; message: string };
  let outcome: Outcome;
  try {
    outcome = await sentOnce(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const clash = await tx
          .select({ id: department.id })
          .from(department)
          .where(sql`lower(${department.name}) = lower(${name})`)
          .then(first);
        if (clash && clash.id !== id) throw new Refused(`There is already a department called ${name}.`);
        if (id) {
          const before = await tx.select().from(department).where(eq(department.id, id)).for("update").then(first);
          if (!before) return { kind: "missing" };
          const changes = diffFields(view(before), view({ name, active }), DEPARTMENT_LABELS);
          if (changes.length === 0) return { kind: "unchanged" };
          await claimSubmission(tx, sent);
          await tx.update(department).set({ name, active }).where(eq(department.id, id));
          await audit(tx, me.id, { entity: "department", entityId: id, action: "updated", summary: `Changed department ${before.name}`, changes });
          return { kind: "saved", id };
        }
        await claimSubmission(tx, sent);
        const row = await tx.insert(department).values({ name, active }).returning({ id: department.id }).then(one);
        await audit(tx, me.id, {
          entity: "department",
          entityId: row.id,
          action: "created",
          summary: `Added department ${name}`,
          changes: diffFields({}, view({ name, active }), DEPARTMENT_LABELS),
        });
        return { kind: "saved", id: row.id };
      })
    );
  } catch (e) {
    if (e instanceof Refused) outcome = { kind: "refused", message: e.message };
    else if (isUniqueViolation(e)) outcome = { kind: "refused", message: `There is already a department called ${name}.` };
    else throw e;
  }

  if (outcome.kind === "refused") {
    await flash(outcome.message, "error");
    redirect(back);
  }
  revalidatePath("/masters/departments");
  revalidatePath("/staff");
  if (outcome.kind === "missing") redirect("/masters/departments");
  if (outcome.kind === "unchanged") {
    await flash("Nothing was changed: the department already reads like that.", "info");
    redirect("/masters/departments");
  }
  await flash("Department saved.");
  redirect("/masters/departments");
}

const HEAD_LABELS = { head: "Head of Department", deputy: "Deputy" };

/**
 * Name a department's Head of Department and its optional deputy (owner,
 * 29 Nov 2026; 0033), or clear either. Under the department's row lock, with
 * the chosen staff records locked FOR SHARE (so saveStaff cannot move or mark
 * one left between the check and the write): each must be a staff record of
 * this department still working here, and never the same record twice
 * (headsRefusal in @/lib/hod-rules; the SQL CHECK
 * department_head_deputy_check refuses it again). A head already named who
 * has since left or moved is refused too: the administrator names someone
 * else or clears it. Audited on the department, by name.
 */
export async function saveDepartmentHeads(fd: FormData): Promise<void> {
  const me = await authorize(["admin"], "saveDepartmentHeads");
  const id = idOf(fd, "departmentId");
  if (!id) redirect("/masters/departments");
  const back = `/masters/departments?edit=${id}`;
  const headId = idOf(fd, "headStaffId");
  const deputyId = idOf(fd, "deputyStaffId");
  // Something sent that is not a staff record's id (an empty choice clears).
  if ((str(fd, "headStaffId") && !headId) || (str(fd, "deputyStaffId") && !deputyId)) {
    await flash("Choose the head and the deputy from the lists.", "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "saveDepartmentHeads", me.id);

  type Outcome = { kind: "saved"; name: string } | { kind: "unchanged" } | { kind: "missing" } | { kind: "refused"; message: string };
  let outcome: Outcome;
  try {
    outcome = await sentOnce(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const before = await tx.select().from(department).where(eq(department.id, id)).for("update").then(first);
        if (!before) return { kind: "missing" };
        const ids = [...new Set([headId, deputyId, before.headStaffId, before.deputyStaffId].filter((v): v is number => v !== null))];
        const rows = ids.length
          ? await tx
              .select({ id: staff.id, name: staff.name, departmentId: staff.departmentId, status: staff.status })
              .from(staff)
              .where(inArray(staff.id, ids))
              .for("share")
          : [];
        const people = new Map<number, HodCandidate>(rows.map((r) => [r.id, r]));
        const refusal = headsRefusal(before, headId, deputyId, people);
        if (refusal) throw new Refused(refusal);
        const nameOf = (sid: number | null) => (sid === null ? null : (people.get(sid)?.name ?? `Staff record ${sid}`));
        const changes = diffFields(
          { head: nameOf(before.headStaffId), deputy: nameOf(before.deputyStaffId) },
          { head: nameOf(headId), deputy: nameOf(deputyId) },
          HEAD_LABELS
        );
        if (before.headStaffId === headId && before.deputyStaffId === deputyId) return { kind: "unchanged" };
        await claimSubmission(tx, sent);
        await tx.update(department).set({ headStaffId: headId, deputyStaffId: deputyId }).where(eq(department.id, id));
        await audit(tx, me.id, {
          entity: "department",
          entityId: id,
          action: "updated",
          summary: `Changed the head and deputy of ${before.name}`,
          changes,
        });
        return { kind: "saved", name: before.name };
      })
    );
  } catch (e) {
    if (e instanceof Refused) outcome = { kind: "refused", message: e.message };
    else throw e;
  }

  if (outcome.kind === "refused") {
    await flash(outcome.message, "error");
    redirect(back);
  }
  revalidatePath("/masters/departments");
  if (outcome.kind === "missing") redirect("/masters/departments");
  if (outcome.kind === "unchanged") {
    // The same form sent twice: the first one saved, so say so rather than "nothing changed".
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash("Nothing was changed: the department already has that head and deputy.", "info");
    redirect(back);
  }
  await flash(`Head and deputy of ${outcome.name} saved.`);
  redirect("/masters/departments");
}

/* ════════════════════════════════════════════════════════════════════════════
 * STAFF RECORDS
 * ════════════════════════════════════════════════════════════════════════════ */

const STAFF_LABELS = {
  name: "Name",
  employeeNo: "Employee number",
  department: "Department",
  designation: "Designation",
  joiningDate: "Joining date",
  phone: "Phone",
  status: "Status",
  leftOn: "Left on",
  reportsTo: "Reports to",
  login: "Login",
};

/** The form's values, as read and checked before the transaction. */
type StaffInput = {
  name: string;
  employeeNo: string;
  departmentId: number;
  designation: string;
  joiningDate: string;
  phone: string | null;
  status: "active" | "left";
  leftOn: string | null;
  reportsTo: number | null;
  userId: number | null;
};

function readStaff(fd: FormData): { ok: true; value: StaffInput } | { ok: false; error: string } {
  const name = str(fd, "name").replace(/\s+/g, " ");
  const employeeNo = normaliseEmployeeNo(str(fd, "employeeNo"));
  const departmentId = idOf(fd, "departmentId");
  const designation = str(fd, "designation").replace(/\s+/g, " ");
  const joiningDate = str(fd, "joiningDate");
  const phone = str(fd, "phone") || null;
  const status = str(fd, "status") === "left" ? "left" : "active";
  const leftOn = status === "left" ? str(fd, "leftOn") : null;
  if (!name) return { ok: false, error: "Give the staff member's name." };
  if (!employeeNo) return { ok: false, error: "Give the employee number." };
  if (!departmentId) return { ok: false, error: "Choose the department." };
  if (!designation) return { ok: false, error: "Give the designation." };
  if (!isIsoDate(joiningDate)) return { ok: false, error: "Give the joining date." };
  if (phone && !/^[0-9+\-\s()]{6,20}$/.test(phone)) return { ok: false, error: "The phone number may hold only digits, spaces, +, - and brackets." };
  if (status === "left") {
    if (!leftOn || !isIsoDate(leftOn)) return { ok: false, error: "Give the date the staff member left." };
    if (leftOn < joiningDate) return { ok: false, error: "The date left cannot be before the joining date." };
  }
  return {
    ok: true,
    value: {
      name,
      employeeNo,
      departmentId,
      designation,
      joiningDate,
      phone,
      status,
      leftOn,
      reportsTo: idOf(fd, "reportsTo"),
      userId: idOf(fd, "userId"),
    },
  };
}

/** What a refused form carries back to itself: its choices, never the name or the phone number. */
function carried(fd: FormData) {
  return {
    employeeNo: str(fd, "employeeNo") || undefined,
    departmentId: str(fd, "departmentId") || undefined,
    designation: str(fd, "designation") || undefined,
    joiningDate: str(fd, "joiningDate") || undefined,
    reportsTo: str(fd, "reportsTo") || undefined,
    userId: str(fd, "userId") || undefined,
  };
}

/**
 * Add a staff record or change one. Under an exclusive lock on the staff
 * table (SHARE ROW EXCLUSIVE: one staff save at a time; reads go on), so two
 * saves at once cannot each pass the loop check and together make a loop:
 *
 *  - the department exists, and is active unless the record already had it;
 *  - the manager (reports to) exists, is not the record itself, is active
 *    unless the record already reported to them, and reporting to them makes
 *    no loop (walking up the chain from the manager never reaches the record);
 *  - the login exists and is linked to no other staff record (UNIQUE);
 *  - the employee number is used by no other record (UNIQUE).
 *
 * A staff member marked left keeps the record and the people who report to
 * them; they drop off the pickers.
 */
export async function saveStaff(fd: FormData): Promise<void> {
  const me = await authorize(["admin"], "saveStaff");
  const id = idOf(fd, "id");
  const formPath = id ? `/staff/${id}` : "/staff/new";
  const back = withParams(formPath, carried(fd));
  const read = readStaff(fd);
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const v = read.value;
  const sent = submissionOf(fd, "saveStaff", me.id);

  type Outcome = { kind: "saved"; id: number } | { kind: "unchanged"; id: number } | { kind: "missing" } | { kind: "refused"; message: string };
  let outcome: Outcome;
  try {
    outcome = await sentOnce(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        await tx.execute(sql`lock table ${staff} in share row exclusive mode`);
        const before = id ? await tx.select().from(staff).where(eq(staff.id, id)).then(first) : undefined;
        if (id && !before) return { kind: "missing" };

        const dept = await tx.select().from(department).where(eq(department.id, v.departmentId)).then(first);
        if (!dept) throw new Refused("Choose the department from the list.");
        if (!dept.active && before?.departmentId !== dept.id) {
          throw new Refused(`${dept.name} is inactive. Choose an active department, or make it active in Masters first.`);
        }

        const managerOf = new Map(
          (await tx.select({ id: staff.id, reportsTo: staff.reportsTo }).from(staff)).map((r) => [r.id, r.reportsTo])
        );
        let manager: { id: number; name: string; status: string } | undefined;
        if (v.reportsTo !== null) {
          if (v.reportsTo === id) throw new Refused("A staff member cannot report to themselves.");
          manager = await tx
            .select({ id: staff.id, name: staff.name, status: staff.status })
            .from(staff)
            .where(eq(staff.id, v.reportsTo))
            .then(first);
          if (!manager) throw new Refused("Choose the manager from the list.");
          if (manager.status !== "active" && before?.reportsTo !== manager.id) {
            throw new Refused(`${manager.name} has left. Choose a manager who is still working here.`);
          }
          if (reportingLoop(id, v.reportsTo, managerOf)) {
            throw new Refused(`${manager.name} already reports, directly or through others, to this staff member. Reporting lines cannot form a loop.`);
          }
        }

        let login: { id: number; name: string; role: string } | undefined;
        if (v.userId !== null) {
          login = await tx
            .select({ id: appUser.id, name: appUser.name, role: appUser.role })
            .from(appUser)
            .where(eq(appUser.id, v.userId))
            .then(first);
          if (!login) throw new Refused("Choose the login from the list.");
          const linked = await tx
            .select({ id: staff.id, name: staff.name })
            .from(staff)
            .where(eq(staff.userId, v.userId))
            .then(first);
          if (linked && linked.id !== id) throw new Refused(`That login is already linked to ${linked.name}'s staff record.`);
        }

        const sameNo = await tx
          .select({ id: staff.id, name: staff.name })
          .from(staff)
          .where(eq(staff.employeeNo, v.employeeNo))
          .then(first);
        if (sameNo && sameNo.id !== id) throw new Refused(`Employee number ${v.employeeNo} is already ${sameNo.name}'s.`);

        // Each record as the audit trail shows it: names, not ids.
        const shown = async (r: StaffInput) => {
          const d = r.departmentId === dept.id ? dept : await tx.select().from(department).where(eq(department.id, r.departmentId)).then(first);
          const m = r.reportsTo === null ? null : r.reportsTo === manager?.id ? manager : await tx.select({ name: staff.name }).from(staff).where(eq(staff.id, r.reportsTo)).then(first);
          const l = r.userId === null ? null : r.userId === login?.id ? login : await tx.select({ name: appUser.name, role: appUser.role }).from(appUser).where(eq(appUser.id, r.userId)).then(first);
          return {
            name: r.name,
            employeeNo: r.employeeNo,
            department: d?.name ?? null,
            designation: r.designation,
            joiningDate: r.joiningDate,
            phone: r.phone,
            status: STAFF_STATUS_LABEL[r.status] ?? r.status,
            leftOn: r.leftOn,
            reportsTo: m?.name ?? null,
            login: l ? `${l.name} (${ROLE_LABEL[l.role] ?? l.role})` : null,
          };
        };
        const after = await shown(v);
        const values = {
          name: v.name,
          employeeNo: v.employeeNo,
          departmentId: v.departmentId,
          designation: v.designation,
          joiningDate: v.joiningDate,
          phone: v.phone,
          status: v.status,
          leftOn: v.leftOn,
          reportsTo: v.reportsTo,
          userId: v.userId,
        };

        if (before) {
          const changes = diffFields(await shown(before), after, STAFF_LABELS);
          if (changes.length === 0) return { kind: "unchanged", id: before.id };
          await claimSubmission(tx, sent);
          await tx.update(staff).set({ ...values, updatedAt: new Date() }).where(eq(staff.id, before.id));
          const leaving = before.status === "active" && v.status === "left";
          await audit(tx, me.id, {
            entity: "staff",
            entityId: before.id,
            action: "updated",
            summary: leaving ? `Marked ${v.name} (${v.employeeNo}) as left` : `Changed staff record ${v.name} (${v.employeeNo})`,
            changes,
          });
          return { kind: "saved", id: before.id };
        }
        await claimSubmission(tx, sent);
        const row = await tx
          .insert(staff)
          .values({ ...values, createdBy: me.id })
          .returning({ id: staff.id })
          .then(one);
        await audit(tx, me.id, {
          entity: "staff",
          entityId: row.id,
          action: "created",
          summary: `Added staff record ${v.name} (${v.employeeNo}), ${dept.name}`,
          changes: diffFields({}, after, STAFF_LABELS),
        });
        return { kind: "saved", id: row.id };
      })
    );
  } catch (e) {
    if (e instanceof Refused) outcome = { kind: "refused", message: e.message };
    // Written by someone else between the check and the write (the lock makes this rare).
    else if (isUniqueViolation(e)) outcome = { kind: "refused", message: "That employee number or login is already on another staff record." };
    else throw e;
  }

  if (outcome.kind === "refused") {
    await flash(outcome.message, "error");
    redirect(back);
  }
  if (outcome.kind === "missing") redirect("/staff");
  revalidatePath("/staff");
  revalidatePath("/staff/reporting");
  if (outcome.kind === "unchanged") {
    await flash("Nothing was changed: the staff record already reads like that.", "info");
    redirect(`/staff/${outcome.id}`);
  }
  await flash(id ? "Staff record saved." : "Staff record added.");
  redirect("/staff");
}

/* ════════════════════════════════════════════════════════════════════════════
 * MODULE ACCESS
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Grant one administration module to one login. Under the login's row lock
 * (so a role change cannot slip in between the check and the grant): the
 * login exists and is enabled, is not the administrator (who has every
 * module), and is not refused the module (payroll is never a clinical
 * role's: grantRefusal in @/lib/modules; the SQL CHECK
 * module_access_grant_payroll_check refuses it again on the role written
 * here); and holds no active grant of it already (one active grant per login
 * and module, a partial UNIQUE index).
 */
export async function grantModuleAccess(fd: FormData): Promise<void> {
  const me = await authorize(["admin"], "grantModuleAccess");
  const back = "/module-access";
  const userId = idOf(fd, "userId");
  const module = str(fd, "module");
  if (!userId || !isAdminModule(module)) {
    await flash("Choose a login and a module.", "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "grantModuleAccess", me.id);

  type Outcome = { kind: "granted"; name: string } | { kind: "refused"; message: string };
  let outcome: Outcome;
  try {
    outcome = await sentOnce(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const user = await tx
          .select({ id: appUser.id, name: appUser.name, role: appUser.role, active: appUser.active })
          .from(appUser)
          .where(eq(appUser.id, userId))
          .for("update")
          .then(first);
        if (!user) throw new Refused("Choose the login from the list.");
        if (!user.active) throw new Refused(`${user.name}'s login is disabled. Enable it in Masters, Users & Roles first.`);
        const refusal = grantRefusal(user.role, module);
        if (refusal) throw new Refused(refusal);
        const held = await tx
          .select({ id: moduleAccessGrant.id })
          .from(moduleAccessGrant)
          .where(and(eq(moduleAccessGrant.userId, user.id), eq(moduleAccessGrant.module, module), isNull(moduleAccessGrant.revokedAt)))
          .then(first);
        if (held) throw new Refused(`${user.name} already has ${ADMIN_MODULE_LABEL[module]}.`);
        await claimSubmission(tx, sent);
        const now = new Date();
        const row = await tx
          .insert(moduleAccessGrant)
          .values({ userId: user.id, module, granteeRole: user.role, grantedBy: me.id, grantedAt: now })
          .returning({ id: moduleAccessGrant.id })
          .then(one);
        await audit(tx, me.id, {
          entity: "module_access",
          entityId: row.id,
          action: "granted",
          summary: `Granted ${ADMIN_MODULE_LABEL[module]} to ${user.name} (${ROLE_LABEL[user.role] ?? user.role})`,
          changes: [{ field: "Module", from: null, to: ADMIN_MODULE_LABEL[module] }],
        });
        return { kind: "granted", name: user.name };
      })
    );
  } catch (e) {
    if (e instanceof Refused) outcome = { kind: "refused", message: e.message };
    else if (isUniqueViolation(e)) outcome = { kind: "refused", message: `That login already has ${ADMIN_MODULE_LABEL[module]}.` };
    else throw e;
  }

  if (outcome.kind === "refused") {
    await flash(outcome.message, "error");
    redirect(back);
  }
  revalidatePath(back);
  await flash(`${ADMIN_MODULE_LABEL[module]} granted to ${outcome.name}.`);
  redirect(back);
}

/** Revoke an active grant. The row is kept, with who revoked it and when; granting again adds a new row. */
export async function revokeModuleAccess(fd: FormData): Promise<void> {
  const me = await authorize(["admin"], "revokeModuleAccess");
  const back = "/module-access";
  const grantId = idOf(fd, "grantId");
  if (!grantId) redirect(back);
  const sent = submissionOf(fd, "revokeModuleAccess", me.id);

  type Outcome = { kind: "revoked"; text: string } | { kind: "missing" } | { kind: "already" };
  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<Outcome> => {
      const grant = await tx
        .select()
        .from(moduleAccessGrant)
        .where(eq(moduleAccessGrant.id, grantId))
        .for("update")
        .then(first);
      if (!grant) return { kind: "missing" };
      if (grant.revokedAt) return { kind: "already" };
      const user = await tx.select({ name: appUser.name }).from(appUser).where(eq(appUser.id, grant.userId)).then(first);
      await claimSubmission(tx, sent);
      await tx
        .update(moduleAccessGrant)
        .set({ revokedBy: me.id, revokedAt: new Date() })
        .where(and(eq(moduleAccessGrant.id, grant.id), isNull(moduleAccessGrant.revokedAt)));
      const label = ADMIN_MODULE_LABEL[grant.module];
      const text = `${label} revoked from ${user?.name ?? "the login"}`;
      await audit(tx, me.id, {
        entity: "module_access",
        entityId: grant.id,
        action: "revoked",
        summary: `Revoked ${label} from ${user?.name ?? "the login"}`,
        changes: [{ field: "Module", from: label, to: null }],
      });
      return { kind: "revoked", text };
    })
  );

  revalidatePath(back);
  if (outcome.kind === "missing") redirect(back);
  if (outcome.kind === "already") {
    await flash("That grant was revoked already.", "info");
    redirect(back);
  }
  await flash(`${outcome.text}.`);
  redirect(back);
}
