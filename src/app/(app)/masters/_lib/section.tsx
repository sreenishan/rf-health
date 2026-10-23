import * as React from "react";
import Link from "next/link";
import { Info, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { TABS } from "./nav";

/**
 * The pieces every Masters section is built from, on the shared design system
 * (src/components/ui): the list and its add/edit form side by side, the row's
 * Edit link, the row being edited, the form's footer and its quiet notes, and
 * the line of facts under the section's title. Presentation only: each page
 * reads its rows and passes them in. Server-compatible: no "use client".
 */

/** A Masters section, by its address in the Masters sections nav. */
export type MastersSection = (typeof TABS)[number]["href"];

/** "1 bed", "12 beds": a count and its noun, the number in the Indian grouping. */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
}

/** The facts under a section's title, one line with a middle dot between them; nothing when there is none. */
export function facts(...parts: (string | false | null | undefined)[]): string | undefined {
  const line = parts.filter(Boolean).join(" · ");
  return line || undefined;
}

/**
 * The section's two columns: the list first, then the add/edit form. Below
 * 1536px the form sits under the list (at most 720px wide); from 2xl they sit
 * side by side, and in a window tall enough for the form it stays pinned under
 * the header while the list scrolls (84px: where the Masters sections nav pins).
 */
export function MasterColumns({ list, form }: { list: React.ReactNode; form: React.ReactNode }) {
  return (
    <div className="grid grid-cols-12 gap-stack">
      <div className="col-span-12 min-w-0 2xl:col-span-8">{list}</div>
      <div className="col-span-12 min-w-0 max-w-[720px] 2xl:top-[84px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start [@media(min-width:96rem)_and_(min-height:720px)]:sticky">
        {form}
      </div>
    </div>
  );
}

/**
 * The row action: "Edit", named for the record it opens (aria-label "Edit
 * <name>", which screen readers and the tests use). A 30px quiet button, 40px
 * on touch, its label aligned with the column's edge.
 */
export function EditLink({ section, id, name }: { section: MastersSection; id: number; name: string }) {
  return (
    <Link
      href={`${section}?edit=${id}`}
      aria-label={`Edit ${name}`}
      className="-mr-[10px] inline-flex h-[30px] items-center gap-[6px] whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:h-[40px]"
    >
      <Pencil size={13} strokeWidth={2} aria-hidden className="shrink-0" />
      Edit
    </Link>
  );
}

/**
 * The row whose record the form is editing: a soft accent ground and an accent
 * edge on its first cell, and `aria-current` so it is said, not only seen.
 * Spread onto the TR.
 */
export function editingRow(on: boolean): { "aria-current"?: "true"; className?: string } {
  if (!on) return {};
  return {
    "aria-current": "true",
    className:
      "bg-accent-soft/60 hover:bg-accent-soft/60 [&>td:first-child]:shadow-[inset_3px_0_0_var(--color-accent)]",
  };
}

/** The column header over the row actions: no visible title, "Actions" for screen readers. */
export const ACTIONS_CELL = "w-[1%] text-right";

/** The form's footer: a hairline, then its one submit button on the right. */
export function FormFooter({ children }: { children: React.ReactNode }) {
  return <div className="mt-[20px] flex justify-end border-t border-line pt-[16px]">{children}</div>;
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
