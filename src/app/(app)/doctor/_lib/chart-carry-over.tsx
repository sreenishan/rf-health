"use client";

import { useRef, useState } from "react";
import { Check, Plus } from "lucide-react";
import { FIELD_PREFIX } from "@/lib/templates/payload";
import { Button } from "@/components/ui/button";

/**
 * What the chart already holds, shown read-only beside a form that may reuse
 * it (the discharge summary). Nothing goes into the form unless the clinician
 * clicks Add on that line (owner decision: nothing clinical is pre-filled). Add
 * appends the line to the named field and never replaces what is there; a line
 * already in the field is not added twice.
 *
 * Rendered inside the `<form>` it feeds, so it finds the field by name. The
 * fields are uncontrolled, so the insert raises an `input` event the way typing
 * would.
 */

export type CarryLine = { key: string; text: string; caption: string };

export type CarryGroup = {
  title: string;
  /** The template field key the lines go into (posted as `f_<key>`). */
  field: string;
  fieldLabel: string;
  lines: CarryLine[];
};

export function ChartCarryOver({ heading, groups }: { heading: string; groups: CarryGroup[] }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<Set<string>>(() => new Set());
  const [status, setStatus] = useState("");

  const fieldOf = (field: string): HTMLTextAreaElement | null => {
    const el = rootRef.current?.closest("form")?.elements.namedItem(`${FIELD_PREFIX}${field}`);
    return el instanceof HTMLTextAreaElement ? el : null;
  };

  const add = (group: CarryGroup, line: CarryLine) => {
    const el = fieldOf(group.field);
    if (!el) return;
    const text = line.text.trim();
    const current = el.value.replace(/\s+$/, "");
    const present = current.includes(text);
    if (!present) {
      el.value = current ? `${current}\n${text}` : text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    setAdded((s) => new Set(s).add(line.key));
    setStatus(present ? `Already in ${group.fieldLabel}.` : `Added to ${group.fieldLabel}.`);
  };

  return (
    <div ref={rootRef} className="border-b border-line bg-surface-3 px-gutter py-[14px]">
      <p className="microlabel">{heading}</p>
      <p className="mt-[2px] text-caption text-ink-3">
        For reference. Nothing here is in the summary unless you add it, one line at a time.
      </p>
      {groups.map((g) => (
        <section key={g.field} className="mt-[12px]">
          <h4 className="text-caption font-semibold text-ink-2">
            {g.title}
            <span className="font-normal text-ink-3"> · Add puts a line into {g.fieldLabel}</span>
          </h4>
          <ul className="mt-[6px] divide-y divide-line overflow-clip rounded-control border border-line bg-surface shadow-card">
            {g.lines.map((l) => {
              const done = added.has(l.key);
              return (
                <li
                  key={l.key}
                  className="flex flex-wrap items-start justify-between gap-x-[12px] gap-y-[6px] px-[12px] py-[10px]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-wrap text-label text-ink">{l.text}</p>
                    <p className="mt-[2px] text-caption tnum text-ink-3">{l.caption}</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={done ? "ghost" : "outline"}
                    aria-label={`${done ? "Added" : "Add"} to ${g.fieldLabel}: ${l.text}`}
                    onClick={() => add(g, l)}
                  >
                    {done ? <Check size={13} /> : <Plus size={13} />}
                    {done ? "Added" : "Add"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
    </div>
  );
}
