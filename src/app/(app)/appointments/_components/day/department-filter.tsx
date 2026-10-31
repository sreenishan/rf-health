import { ChoiceChips } from "../../_lib/scheduling-ui";
import { withParams } from "../../_lib/scheduling";

/**
 * The Consulting Day's department filter: the booking form's specialty chips
 * (ChoiceChips, the same look and the same aria-current="true" on the chip
 * shown), one per department that has a consultant on the board, after "All
 * departments". Each chip is a plain link to the same day with `?dept=` (the
 * department's name, as consultants file it), so the filter is a read of the
 * URL and nothing else: it only narrows which consultants' columns and agenda
 * rows are drawn. "All departments" drops the parameter, the board as it is
 * without a filter.
 */
export function DepartmentFilter({
  departments,
  current,
  date,
}: {
  /** The day's departments, in the board's column order. */
  departments: string[];
  /** The department shown, or undefined for all of them. */
  current?: string;
  /** The day as the URL carries it (undefined on today's board, which has no `date`). */
  date?: string;
}) {
  const href = (dept?: string) => withParams("/appointments", { date, dept });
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
