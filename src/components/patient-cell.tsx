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
 *    trailing    optional; beside the name (the quick view button); stays clickable over a stretched link
 *    children    optional; a third line for badges (triage, flags)
 *    stretch     optional; the name link covers the whole row (the row must be `relative`, as on /opd)
 *    truncate    optional; one line each, with an ellipsis and the full name in a tooltip
 *    className   on the wrapper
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
  trailing,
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
  trailing?: React.ReactNode;
  children?: React.ReactNode;
  stretch?: boolean;
  truncate?: boolean;
  className?: string;
}) {
  const nameClass = cn("min-w-0 font-semibold text-ink", truncate && "truncate");
  const facts: React.ReactNode[] = [
    uhidHref ? (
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
  ];
  if (age != null && sex) {
    // One unit: in a narrow column "46 / F" never splits into "46 /" and "F".
    facts.push(
      <span key="age" className="tnum whitespace-nowrap">
        {ageSex(age, sex)}
      </span>
    );
  }
  if (department) facts.push(<span key="department">{department}</span>);
  if (meta) facts.push(<span key="meta">{meta}</span>);

  return (
    <div data-patient-cell className={cn("min-w-0", className)}>
      <div className="flex min-w-0 items-center gap-[6px]">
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
        {facts.map((f, i) => (
          <React.Fragment key={i}>
            {i > 0 && (
              <span aria-hidden className="mx-[5px]">
                ·
              </span>
            )}
            {f}
          </React.Fragment>
        ))}
      </div>
      {children && <div className="mt-[6px] flex flex-wrap items-center gap-[6px]">{children}</div>}
    </div>
  );
}
