import * as React from "react";
import Link from "next/link";
import { Info, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { STACK_550, STACK_600, STACK_652, type StackClasses } from "@/components/ui/stacked-table";
import { PageHeader } from "@/components/ui/panel";
import { TABS } from "./nav";

/**
 * The pieces every Masters section is built from, on the shared design system
 * (src/components/ui): the section's own title, the list and its add/edit form
 * side by side, the row's Edit link, the row being edited, the form's footer
 * and its quiet notes. Presentation only: each page reads its rows and passes
 * them in. Server-compatible: no "use client".
 */

/** A Masters section, by its address in the Masters sections nav. */
export type MastersSection = (typeof TABS)[number]["href"];

/**
 * The anchor on every section's add/edit form. A row's Edit link jumps to it
 * (UI-38), so the form is in view however long the list above it is.
 */
export const EDIT_FORM_ID = "edit-form";

/** A section's own name: its label in the Masters sections nav ("Beds", "Drug Formulary"). */
export function sectionTitle(section: MastersSection): string {
  return TABS.find((t) => t.href === section)?.label ?? "Masters";
}

/**
 * The section's page header (UI-38): the section's own name as the page's one
 * h1, so each of the thirteen sections says where you are; the area itself is
 * named by the header's breadcrumb and the Masters sections nav.
 */
export function MastersHeader({
  section,
  subtitle,
  actions,
}: {
  section: MastersSection;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return <PageHeader title={sectionTitle(section)} subtitle={subtitle} actions={actions} />;
}

/** A record's edit address: the section with ?edit=<id>, jumping to the form (UI-38). */
export function editHref(section: MastersSection, id: number): string {
  return `${section}?edit=${id}#${EDIT_FORM_ID}`;
}

/** "1 bed", "12 beds": a count and its noun, the number in the Indian grouping. */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
}

/**
 * The section's two columns: the list first, then the add/edit form. Below
 * 1536px the form sits under the list (at most 720px wide); from 2xl they sit
 * side by side, and in a window tall enough for the form it stays pinned under
 * the header while the list scrolls (84px: where the Masters sections nav pins).
 * The form's column is the #edit-form anchor (UI-38); a jump to it stops 84px
 * down, clear of the 61px header.
 *
 *  formId     the form column's anchor: #edit-form (default), or a second
 *             form's own on the same page (a specialty's note fields,
 *             #field-form)
 *  pin        false for a form taller than a 720px window (Users, Specialties):
 *             pinned, its Save button would sit below the window's edge until
 *             the list ran out; it then scrolls with the page like the list
 *  wide       true for a list too wide for two thirds of the row at 1536 (Specialties and its note fields,
 *             about 620 to 640px): the list keeps the row's width, the form under it, until 1700px
 *  className  on the grid (a second pair of columns adds its top margin)
 */
export function MasterColumns({
  list,
  form,
  formId = EDIT_FORM_ID,
  pin = true,
  wide = false,
  className,
}: {
  list: React.ReactNode;
  form: React.ReactNode;
  formId?: string;
  pin?: boolean;
  wide?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("grid grid-cols-12 gap-stack", className)}>
      <div className={cn("col-span-12 min-w-0", wide ? "min-[1700px]:col-span-8" : "2xl:col-span-8")}>{list}</div>
      <div
        id={formId}
        className={cn(
          "col-span-12 min-w-0 max-w-[720px] scroll-mt-[84px]",
          wide
            ? "min-[1700px]:col-span-4 min-[1700px]:max-w-none min-[1700px]:self-start"
            : "2xl:col-span-4 2xl:max-w-none 2xl:self-start",
          pin &&
            (wide
              ? "min-[1700px]:top-[84px] [@media(min-width:1700px)_and_(min-height:720px)]:sticky"
              : "2xl:top-[84px] [@media(min-width:96rem)_and_(min-height:720px)]:sticky")
        )}
      >
        {form}
      </div>
    </div>
  );
}

/** The row action's look: a 30px quiet accent button (40px on touch), its label aligned with the column's edge. */
const EDIT_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center gap-[6px] whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:h-[40px]";

/**
 * The row action "Edit" with its own address and accessible name, for a row
 * that is not one of the section's records (a specialty's note field, "Edit
 * field <label>"). A record's row uses EditLink.
 */
export function EditAction({ href, label, className }: { href: string; label: string; className?: string }) {
  return (
    <Link href={href} aria-label={label} className={cn(EDIT_ACTION, className)}>
      <Pencil size={13} strokeWidth={2} aria-hidden className="shrink-0" />
      Edit
    </Link>
  );
}

/**
 * The row action: "Edit", named for the record it opens (aria-label "Edit
 * <name>", which screen readers and the tests use). It opens the record in the
 * form and jumps to it (UI-38). `className` only adjusts its place in the cell
 * (mr-0 when another action follows it).
 */
export function EditLink({
  section,
  id,
  name,
  className,
}: {
  section: MastersSection;
  id: number;
  name: string;
  className?: string;
}) {
  return <EditAction href={editHref(section, id)} label={`Edit ${name}`} className={className} />;
}

/** The accent edge of the edited row, one per Masters stack set (written out in full for Tailwind's scan). */
const EDGE: { set: StackClasses; edge: string }[] = [
  {
    set: STACK_550,
    edge: "shadow-[inset_3px_0_0_var(--color-accent)] @min-[550px]:shadow-none @min-[550px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-accent)]",
  },
  {
    set: STACK_600,
    edge: "shadow-[inset_3px_0_0_var(--color-accent)] @min-[600px]:shadow-none @min-[600px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-accent)]",
  },
  {
    set: STACK_652,
    edge: "shadow-[inset_3px_0_0_var(--color-accent)] @min-[652px]:shadow-none @min-[652px]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--color-accent)]",
  },
];

/**
 * The row whose record the form is editing: a soft accent ground and a 3px
 * accent edge on its left, `aria-current` so it is said, not only seen, and
 * `data-editing` (a test hook). Spread onto the TR; `className` is the row's own
 * (a stacked table's row classes), kept on every row, the edited one included.
 *
 * A Masters list stacks below 550px of card (STACK_550), or 600 or 652px for
 * the wider lists (STACK_600, STACK_652). The edge follows the breakpoint of the
 * set the row classes come from, as a stacked set's `critical` does: in the
 * table, on the first cell; on a stacked record, on the record itself (on its
 * first cell it would sit over the first letters of the record's name). The
 * set is matched by its row classes as passed (`S.row`), not by searching them;
 * a row from no Masters set gets no edge, only the accent ground.
 */
export function editingRow(
  on: boolean,
  className?: string
): { "aria-current"?: "true"; "data-editing"?: true; className?: string } {
  if (!on) return className ? { className } : {};
  const edge = EDGE.find((e) => className === e.set.row)?.edge;
  return {
    "aria-current": "true",
    "data-editing": true,
    className: cn(className, "bg-accent-soft/60 hover:bg-accent-soft/60", edge),
  };
}

/**
 * The row-actions column, on its header cell (no visible title; srLabel
 * "Actions" for screen readers) and on each row's cell: as narrow as its link,
 * right-aligned.
 */
export const ACTIONS_CELL = "w-[1%] text-right";

/** The form's footer: a hairline, then its submit button on the right (a Cancel link before it, where there is one). */
export function FormFooter({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-[20px] flex flex-wrap items-center justify-end gap-[8px] border-t border-line pt-[16px]">
      {children}
    </div>
  );
}

/** A quiet note under a form's fields: what the form does not change, or where a value goes. */
export function FormNote({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("mt-[16px] flex items-start gap-[6px] text-caption text-ink-3", className)}>
      <Info size={14} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
