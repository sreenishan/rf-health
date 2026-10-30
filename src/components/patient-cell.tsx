import * as React from "react";
import Link from "next/link";
import { ageSex, cn } from "@/lib/utils";

/**
 * PatientCell (UI-06): one compact identity cell for every worklist, so a list needs no separate UHID, Age/Sex
 * or Department columns and its action stays in view at 1024 and 1440. First line the name; second line
 * "UHID · age / sex · department" (and any extra fact, e.g. the payer); then optional badges.
 *
 * API
 *  <PatientCell name={r.name} href={`/patients/${r.patientId}`} uhid={r.uhid} age={r.age} sex={r.sex}
 *               department={r.department} trailing={<QuickViewButton patientId={r.patientId} name={r.name} />} />
 *    name        the patient's name (the link's accessible name is exactly this)
 *    href        optional; the name links here (the record, or the work item where the screen says so)
 *    uhid        shown in the mono face, as on the released queues
 *    uhidHref    optional; the UHID links here (e.g. the record, when the name opens the work item)
 *    age, sex    optional; formatted by ageSex() from @/lib/utils, the one place that wording lives
 *    department  optional; the last standard fact on the second line
 *    meta        optional; one more fact after the department (a payer, a bed)
 *    metaClassName optional; on the meta fact and its separator together, e.g. to show it only where the
 *                screen has no column for it (the register's locality below 1040px)
 *    trailing    optional; beside the name (the quick view button); stays clickable over a stretched link
 *    wrapTrailing optional; in a stacked table's card under 860px (an `@container`), the trailing item may go
 *                under a long name instead of beside it, so the name's longest word and the item never add up to
 *                the column's floor (beside it, as before, from 860px)
 *    children    optional; a third line for badges (triage, flags)
 *    stretch     optional; the name link covers the whole row (the row must be `relative`, as on /opd)
 *    truncate    optional; one line each, with an ellipsis and the full name in a tooltip
 *    className   on the wrapper
 *
 * The second line wraps at its separators, each "·" ending a line and never starting one: each fact is one unit
 * (age and sex, the department, the meta), so a narrow column reads "RFH/2026/00103 · 46 / F ·" then "General
 * Medicine". A department or meta wider than the column wraps between its own words, so it never widens a
 * table; in a tight table that can also happen to a shorter one ("General" / "Medicine").
 *
 * Words only, no new wording: the cell prints what it is given. Test hook: `data-patient-cell` on the wrapper.
 * Server-compatible (no "use client", no hooks), so client lists can use it too.
 */
export function PatientCell({
  name,
  href,
  uhid,
  uhidHref,
  age,
  sex,
  department,
  meta,
  metaClassName,
  trailing,
  wrapTrailing = false,
  children,
  stretch = false,
  truncate = false,
  className,
}: {
  name: string;
  href?: string;
  uhid: string;
  uhidHref?: string;
  age?: number | null;
  sex?: string | null;
  department?: React.ReactNode;
  meta?: React.ReactNode;
  metaClassName?: string;
  trailing?: React.ReactNode;
  wrapTrailing?: boolean;
  children?: React.ReactNode;
  stretch?: boolean;
  truncate?: boolean;
  className?: string;
}) {
  const nameClass = cn("min-w-0 font-semibold text-ink", truncate && "truncate");
  // Each fact, and whether it is its own wrapping box (a department or meta that may take more than one line).
  const facts: { node: React.ReactNode; box?: boolean }[] = [];
  facts.push({
    node: uhidHref ? (
      <Link
        key="uhid"
        href={uhidHref}
        className="relative z-[1] font-mono tnum underline-offset-2 hover:text-accent hover:underline"
      >
        {uhid}
      </Link>
    ) : (
      <span key="uhid" className="font-mono tnum">
        {uhid}
      </span>
    ),
  });
  if (age != null && sex) {
    // One unit: in a narrow column "46 / F" never splits into "46 /" and "F".
    facts.push({
      node: (
        <span key="age" className="tnum whitespace-nowrap">
          {ageSex(age, sex)}
        </span>
      ),
    });
  }
  // A department and a meta are boxes of their own (with `truncate`, one line each). The line breaks after a
  // separator (the <wbr> below); a box wraps between its own words when it is wider than the column
  // ("Cardiothoracic and Vascular Surgery (Adult and Paediatric)"), so it never widens a table. In a tight table
  // the column may also be narrowed until a shorter department takes two lines, between its words.
  if (department) facts.push({ node: department, box: true });
  if (meta) facts.push({ node: meta, box: true });
  const box = truncate ? "whitespace-nowrap" : "inline-block max-w-full whitespace-normal";
  const hidesMeta = (i: number) => Boolean(metaClassName && meta) && i === facts.length - 1;

  return (
    <div data-patient-cell className={cn("min-w-0", className)}>
      <div
        className={cn(
          "flex min-w-0 items-center gap-[6px]",
          wrapTrailing && "flex-wrap gap-y-[4px] @min-[860px]:flex-nowrap"
        )}
      >
        {href ? (
          <Link
            href={href}
            title={truncate ? name : undefined}
            className={cn(
              nameClass,
              "underline-offset-2 hover:text-accent hover:underline",
              stretch && "after:absolute after:inset-0"
            )}
          >
            {name}
          </Link>
        ) : (
          <span title={truncate ? name : undefined} className={nameClass}>
            {name}
          </span>
        )}
        {trailing && <span className="relative z-[1] inline-flex shrink-0">{trailing}</span>}
      </div>
      <div className={cn("mt-[2px] text-caption text-ink-3", truncate && "truncate")}>
        {facts.map((f, i) => {
          // The separator stays at the end of a line, never at the start of the next. It closes the fact before it
          // (inside a department's or meta's own box, so a break can never fall between the box and its dot) and
          // the break opportunity (wbr) comes after it. metaClassName hides the meta and the separator before it.
          const last = i === facts.length - 1;
          const sep = !last && (
            <span aria-hidden className={cn("mx-[5px]", hidesMeta(i + 1) && metaClassName)}>
              ·
            </span>
          );
          const fact = f.box ? (
            <span className={box}>
              {f.node}
              {sep}
            </span>
          ) : (
            <>
              {f.node}
              {sep}
            </>
          );
          return (
            <React.Fragment key={i}>
              {hidesMeta(i) ? <span className={metaClassName}>{fact}</span> : fact}
              {!last && <wbr />}
            </React.Fragment>
          );
        })}
      </div>
      {children && <div className="mt-[6px] flex flex-wrap items-center gap-[6px]">{children}</div>}
    </div>
  );
}
