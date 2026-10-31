import { ChoiceChips } from "../../_lib/scheduling-ui";
import { withParams } from "../../_lib/scheduling";

/**
 * The Appointments department filter (the Day, Week and List views): the booking form's specialty chips
 * (ChoiceChips, the same look and the same aria-current="true" on the chip
 * shown), one per department that has a consultant on the board, after "All
 * departments". Each chip is a plain link to the same day with `?dept=` (the
 * department's name, as consultants file it), so the filter is a read of the
 * URL and nothing else: it only narrows which consultants' columns, agenda
 * rows or bookings are drawn. "All departments" drops the parameter, the view
 * as it is without a filter. The view's other parameters (`params`: the day,
 * and the Week and List views' own) ride along on every chip.
 */
export function DepartmentFilter({
  departments,
  current,
  params,
}: {
  /** The day's departments, in the board's column order. */
  departments: string[];
  /** The department shown, or undefined for all of them. */
  current?: string;
  /** The rest of the view's URL: `date` as the URL carries it (none on today's board), `view`, `range`, `status`. */
  params: Record<string, string | undefined>;
}) {
  const href = (dept?: string) => withParams("/appointments", { ...params, dept });
  return (
    <nav aria-label="Department" className="border-b border-line px-gutter-sm py-[10px] sm:px-gutter">
      <ChoiceChips
        items={[
          { href: href(), label: "All departments", current: current === undefined },
          ...departments.map((d) => ({ href: href(d), label: d, current: d === current })),
        ]}
      />
    </nav>
  );
}
