/**
 * Migration 0019 (clinical template versions, Specialty EMR Phase 1) on a
 * DISPOSABLE schema only: apply, check, probe the constraints (rolled back),
 * roll back, re-apply, run again on top of itself. The guards and the steps are
 * tests/disposable/cycle.ts's (modelled on migration-0018.ts).
 *
 *   MIG_SCHEMA=mig_<name> npx tsx --env-file=<.env.local> tests/disposable/migration-0019.ts <apply|rollback|check|cycle>
 */
import { main } from "./cycle";

const HASH = (c: string) => c.repeat(64);
const DEF = (key: string, version: number) => JSON.stringify({ key, version, title: "T", department: "All", sections: [] });

main({
  tag: "0019_template_versions",
  newTables: ["clinical_template_version"],
  newColumns: { clinical_note: ["template_version_id"] },
  newConstraints: [
    "clinical_template_version_version_check",
    "clinical_template_version_hash_check",
    "clinical_template_version_definition_check",
    "clinical_template_version_content_hash_unique",
    "clinical_template_version_key_version_unique",
    "clinical_note_template_version_fk",
  ],
  newIndexes: ["clinical_note_template_version_idx"],
  existingRows: { clinical_note: "template_version_id is null" },
  probes: async (q, attempt, check) => {
    const ins = `insert into clinical_template_version (template_key, version, content_hash, definition) values ($1, $2, $3, $4::jsonb)`;
    check("a definition with its key, version and a 64-hex hash inserts", (await attempt(ins, ["general-medicine", 1, HASH("a"), DEF("general-medicine", 1)])) === "ok");
    check("the same hash again is refused (content_hash unique)", (await attempt(ins, ["general-medicine", 2, HASH("a"), DEF("general-medicine", 2)])) === "23505");
    check("the same key and version again is refused (key_version unique)", (await attempt(ins, ["general-medicine", 1, HASH("b"), DEF("general-medicine", 1)])) === "23505");
    check("version 0 is refused (version CHECK)", (await attempt(ins, ["orthopaedics", 0, HASH("c"), DEF("orthopaedics", 0)])) === "23514");
    check("a hash that is not 64 lower-case hex digits is refused (hash CHECK)", (await attempt(ins, ["orthopaedics", 1, "ABC", DEF("orthopaedics", 1)])) === "23514");
    check("a definition naming another key is refused (definition CHECK)", (await attempt(ins, ["orthopaedics", 1, HASH("d"), DEF("paediatrics", 1)])) === "23514");
    check("a definition naming another version is refused (definition CHECK)", (await attempt(ins, ["orthopaedics", 1, HASH("e"), DEF("orthopaedics", 2)])) === "23514");
    check("a definition that is not an object is refused (definition CHECK)", (await attempt(ins, ["orthopaedics", 1, HASH("f"), "[]"])) === "23514");
    const v = (await q<{ id: number }>(`select id from clinical_template_version where content_hash = $1`, [HASH("a")]))[0]?.id;
    const note = (await q<{ id: number }>(`select id from clinical_note order by id limit 1`))[0]?.id;
    if (v && note) {
      check("a note takes the id of a stored definition", (await attempt(`update clinical_note set template_version_id = $2 where id = $1`, [note, v])) === "ok");
      check("a note naming no stored definition is refused (foreign key)", (await attempt(`update clinical_note set template_version_id = 2147483000 where id = $1`, [note])) === "23503");
    } else check("the clone has a clinical note to probe the foreign key with", false);
  },
});
