/**
 * Migration 0020 (a consultant's specialties, designation and active flag,
 * Specialty EMR Phase 2) on a DISPOSABLE schema only: apply, check the
 * backfill, probe the constraints (rolled back), roll back, re-apply, run again
 * on top of itself. The guards and the steps are tests/disposable/cycle.ts's.
 *
 *   MIG_SCHEMA=mig_<name> npx tsx --env-file=<.env.local> tests/disposable/migration-0020.ts <apply|rollback|check|cycle>
 */
import { main } from "./cycle";

main({
  tag: "0020_consultant_specialties",
  newTables: ["consultant_specialty"],
  newColumns: { consultant: ["designation", "active"] },
  newConstraints: [
    "consultant_specialty_consultant_specialty_unique",
    "consultant_specialty_consultant_id_consultant_id_fk",
    "consultant_specialty_specialty_id_specialty_id_fk",
    "consultant_specialty_primary_active_check",
    "consultant_designation_check",
  ],
  newIndexes: ["consultant_specialty_one_primary", "consultant_specialty_specialty_idx"],
  existingRows: { consultant: "designation is null and active" },
  present: async (q, check) => {
    const matched = (
      await q<{ n: number }>(
        `select count(*)::int n from consultant c where exists (select 1 from specialty s where lower(s.name) = lower(c.department))`
      )
    )[0].n;
    const primaries = (
      await q<{ n: number }>(
        `select count(*)::int n from consultant_specialty cs join consultant c on c.id = cs.consultant_id join specialty s on s.id = cs.specialty_id
          where cs.is_primary and cs.active and lower(s.name) = lower(c.department)`
      )
    )[0].n;
    check(
      "the backfill gives every consultant whose department is a specialty that specialty as primary",
      primaries === matched && matched > 0,
      `${primaries}/${matched}`
    );
    const others = (await q<{ n: number }>(`select count(*)::int n from consultant_specialty where not is_primary`))[0].n;
    check("the backfill adds no additional specialty", others === 0, `${others}`);
  },
  probes: async (q, attempt, check) => {
    const c = (await q<{ id: number }>(`select id from consultant order by id limit 1`))[0]?.id;
    const primary = (await q<{ s: number }>(`select specialty_id s from consultant_specialty where consultant_id = $1 and is_primary`, [c]))[0]?.s;
    const other = (await q<{ id: number }>(`select id from specialty where id <> $1 order by id limit 1`, [primary ?? 0]))[0]?.id;
    if (!c || !primary || !other) return check("the clone has a consultant with a primary specialty and another specialty", false);
    const ins = `insert into consultant_specialty (consultant_id, specialty_id, is_primary, active) values ($1, $2, $3, $4)`;
    check("an additional specialty inserts", (await attempt(ins, [c, other, false, true])) === "ok");
    check("the same specialty twice for one consultant is refused (unique)", (await attempt(ins, [c, other, false, true])) === "23505");
    check(
      "a second primary is refused (one primary per consultant)",
      (await attempt(`update consultant_specialty set is_primary = true where consultant_id = $1 and specialty_id = $2`, [c, other])) === "23505"
    );
    check(
      "an inactive primary is refused (primary_active CHECK)",
      (await attempt(`update consultant_specialty set active = false where consultant_id = $1 and is_primary`, [c])) === "23514"
    );
    check(
      "withdrawing an additional specialty is accepted",
      (await attempt(`update consultant_specialty set active = false where consultant_id = $1 and specialty_id = $2`, [c, other])) === "ok"
    );
    check("a link naming no consultant is refused (foreign key)", (await attempt(ins, [2147483000, other, false, true])) === "23503");
    check("a link naming no specialty is refused (foreign key)", (await attempt(ins, [c, 2147483000, false, true])) === "23503");
    check("a designation from the list is accepted", (await attempt(`update consultant set designation = 'Senior Consultant' where id = $1`, [c])) === "ok");
    check("an empty designation is refused (designation CHECK)", (await attempt(`update consultant set designation = '  ' where id = $1`, [c])) === "23514");
    check("an inactive consultant is accepted", (await attempt(`update consultant set active = false where id = $1`, [c])) === "ok");
    check("active cannot be NULL", (await attempt(`update consultant set active = null where id = $1`, [c])) === "23502");
  },
});
