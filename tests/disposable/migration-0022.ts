/**
 * Migration 0022 (calendar_event, hospital feedback step 2: Appointments
 * become Calendar) on a DISPOSABLE schema only: apply, check, probe the
 * calendar_event CHECKs and keys (rolled back), roll back, re-apply, run again
 * on top of itself. The guards and the steps are tests/disposable/cycle.ts's.
 * 0022 adds one table and changes no existing row, so nothing is left out of
 * the row fingerprint.
 *
 *   MIG_SCHEMA=mig_<name> npx tsx --env-file=<.env.local> tests/disposable/migration-0022.ts <apply|rollback|check|cycle>
 */
import { main } from "./cycle";

type Col =
  | "consultant_id" | "title" | "type" | "starts_at" | "ends_at" | "all_day" | "location" | "notes" | "created_by"
  | "cancelled_at" | "cancelled_by" | "cancel_reason";

main({
  tag: "0022_calendar_event",
  newTables: ["calendar_event"],
  newColumns: {},
  newConstraints: [
    "calendar_event_consultant_id_consultant_id_fk",
    "calendar_event_created_by_app_user_id_fk",
    "calendar_event_cancelled_by_app_user_id_fk",
    "calendar_event_type_check",
    "calendar_event_time_check",
    "calendar_event_title_check",
    "calendar_event_cancel_check",
  ],
  newIndexes: ["calendar_event_consultant_starts_idx"],
  present: async (q, check) => {
    const cols = await q<{ column_name: string; is_nullable: string; column_default: string | null }>(
      `select column_name, is_nullable, column_default from information_schema.columns
        where table_schema = current_schema() and table_name = 'calendar_event' order by ordinal_position`
    );
    const all = cols.find((c) => c.column_name === "all_day");
    check("calendar_event has its 15 columns", cols.length === 15, cols.map((c) => c.column_name).join(", "));
    check("all_day is NOT NULL, false by default", all?.is_nullable === "NO" && /false/.test(all?.column_default ?? ""));
  },
  probes: async (q, attempt, check) => {
    const consultant = (await q<{ id: number }>(`select id from consultant order by id limit 1`))[0]?.id;
    const user = (await q<{ id: number }>(`select id from app_user order by id limit 1`))[0]?.id;
    if (!consultant || !user) return check("the clone has a consultant and a login for the probes", false);
    const row = (over: Partial<Record<Col, unknown>>) => {
      const v: Record<string, unknown> = {
        consultant_id: consultant,
        title: "Monthly review with the CEO",
        type: "meeting",
        starts_at: "2026-11-18T09:00:00+05:30",
        ends_at: "2026-11-18T10:00:00+05:30",
        created_by: user,
        ...over,
      };
      const cols = Object.keys(v);
      const params = cols.map((_, i) => "$" + (i + 1)).join(", ");
      return attempt(`insert into calendar_event (${cols.map((c) => `"${c}"`).join(", ")}) values (${params})`, Object.values(v));
    };
    check("a meeting inserts", (await row({})) === "ok");
    for (const type of ["surgery_block", "leave", "rounds", "other"]) check(`type ${type} inserts`, (await row({ type })) === "ok");
    check("an unknown type is refused (type CHECK)", (await row({ type: "appointment" })) === "23514");
    check("an end before the start is refused (time CHECK)", (await row({ ends_at: "2026-11-18T08:00:00+05:30" })) === "23514");
    check("an end equal to the start is refused (time CHECK)", (await row({ ends_at: "2026-11-18T09:00:00+05:30" })) === "23514");
    check("a blank title is refused (title CHECK)", (await row({ title: "   " })) === "23514");
    check(
      "a cancellation with who, when and a reason inserts",
      (await row({ cancelled_at: "2026-11-17T12:00:00+05:30", cancelled_by: user, cancel_reason: "Meeting moved by the CEO's office" })) === "ok"
    );
    check("a cancellation without a reason is refused (cancel CHECK)", (await row({ cancelled_at: "2026-11-17T12:00:00+05:30", cancelled_by: user })) === "23514");
    check("a cancellation without who is refused (cancel CHECK)", (await row({ cancelled_at: "2026-11-17T12:00:00+05:30", cancel_reason: "Moved" })) === "23514");
    check("a reason without a cancellation is refused (cancel CHECK)", (await row({ cancel_reason: "Moved" })) === "23514");
    check("an event naming no consultant is refused (foreign key)", (await row({ consultant_id: 2147483000 })) === "23503");
    check("an event naming no login is refused (foreign key)", (await row({ created_by: 2147483000 })) === "23503");
  },
});
