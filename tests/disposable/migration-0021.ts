/**
 * Migration 0021 (Ophthalmology and refraction, Specialty EMR Phase 3) on a
 * DISPOSABLE schema only: apply, check, probe the refraction CHECKs (rolled
 * back), roll back, re-apply, run again on top of itself. The guards and the
 * steps are tests/disposable/cycle.ts's. The Ophthalmology specialty row the
 * file adds is left out of the row fingerprint: the rollback keeps it (visits
 * may name it), and running the file again adds nothing.
 *
 *   MIG_SCHEMA=mig_<name> npx tsx --env-file=<.env.local> tests/disposable/migration-0021.ts <apply|rollback|check|cycle>
 */
import { main } from "./cycle";

type Col =
  | "encounter_id" | "recorded_by" | "od_unaided_va" | "os_unaided_va" | "od_sphere" | "os_sphere" | "od_cylinder"
  | "os_cylinder" | "od_axis" | "os_axis" | "od_add" | "os_add" | "iop_od" | "iop_os" | "iop_method";

main({
  tag: "0021_ophthalmology_refraction",
  newTables: ["refraction"],
  newColumns: {},
  newConstraints: [
    "refraction_encounter_id_encounter_id_fk",
    "refraction_recorded_by_app_user_id_fk",
    "refraction_axis_check",
    "refraction_iop_check",
    "refraction_sphere_check",
    "refraction_cylinder_check",
    "refraction_add_check",
    "refraction_power_step_check",
    "refraction_iop_method_check",
    "refraction_has_reading_check",
  ],
  newIndexes: ["refraction_encounter_idx"],
  addedRows: { specialty: `name = 'Ophthalmology'` },
  present: async (q, check) => {
    const s = await q<{ template_key: string; performs_surgery: boolean; active: boolean }>(
      `select template_key, performs_surgery, active from specialty where lower(name) = 'ophthalmology'`
    );
    check(
      "Ophthalmology is in the Specialties master, in the ophthalmology template, performing surgery, inactive (a draft template)",
      s.length === 1 && s[0].template_key === "ophthalmology" && s[0].performs_surgery && !s[0].active,
      JSON.stringify(s)
    );
  },
  probes: async (q, attempt, check) => {
    const enc = (await q<{ id: number }>(`select id from encounter order by id limit 1`))[0]?.id;
    const user = (await q<{ id: number }>(`select id from app_user order by id limit 1`))[0]?.id;
    if (!enc || !user) return check("the clone has an encounter and a login for the probes", false);
    const row = (over: Partial<Record<Col, unknown>>) => {
      const v: Record<string, unknown> = { encounter_id: enc, recorded_by: user, ...over };
      const cols = Object.keys(v);
      const params = cols.map((_, i) => "$" + (i + 1)).join(", ");
      return attempt(`insert into refraction (${cols.map((c) => `"${c}"`).join(", ")}) values (${params})`, Object.values(v));
    };
    check(
      "a full reading inserts",
      (await row({ od_unaided_va: "6/9", od_sphere: -1.25, od_cylinder: -0.5, od_axis: 180, od_add: 2, iop_od: 18, iop_method: "Goldmann applanation" })) === "ok"
    );
    check("axis 181 is refused (axis CHECK)", (await row({ od_axis: 181 })) === "23514");
    check("axis -1 is refused (axis CHECK)", (await row({ os_axis: -1 })) === "23514");
    check("IOP 81 is refused (iop CHECK)", (await row({ iop_os: 81 })) === "23514");
    check("IOP 80 is accepted", (await row({ iop_od: 80 })) === "ok");
    check("sphere +30.25 is refused (sphere CHECK)", (await row({ os_sphere: 30.25 })) === "23514");
    check("sphere -30.00 is accepted", (await row({ od_sphere: -30 })) === "ok");
    check("cylinder -30.25 is refused (cylinder CHECK)", (await row({ od_cylinder: -30.25 })) === "23514");
    check("a negative add is refused (add CHECK)", (await row({ os_add: -0.25 })) === "23514");
    check("a power off the 0.25 steps is refused (power_step CHECK)", (await row({ od_sphere: 1.3 })) === "23514");
    check(
      "a method with no pressure is refused (iop_method CHECK)",
      (await row({ od_unaided_va: "6/6", iop_method: "Rebound tonometry" })) === "23514"
    );
    check("a row with no reading is refused (has_reading CHECK)", (await row({})) === "23514");
    check("a refraction naming no visit is refused (foreign key)", (await row({ encounter_id: 2147483000, od_unaided_va: "6/6" })) === "23503");
    check("a refraction naming no login is refused (foreign key)", (await row({ recorded_by: 2147483000, od_unaided_va: "6/6" })) === "23503");
  },
});
