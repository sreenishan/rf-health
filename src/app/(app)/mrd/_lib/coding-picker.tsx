"use client";

import * as React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Code, DiagnosisTypeBadge } from "./ui";
import {
  CARRY_PARAM,
  MAX_CARRIED,
  normaliseSelection,
  trayItems,
  type CodingSelection,
} from "./coding-selection";

/**
 * The live parts of the ICD-10 coding picker (UI-20). The coding form itself stays server-drawn (its radio and
 * checkboxes, `primaryCodeId` and `secondaryCodeIds`, posted to codeEncounter exactly as before); these two read
 * its ticks as they change:
 *
 * - CarrySelection, inside the search form: hidden `primary` / `secondary` fields, so a new search brings the
 *   choices back ticked and codes from two searches can be combined before the one save.
 * - SelectedTray, inside the coding form above Save: each chosen code in full (primary first), each with Remove,
 *   which unticks that code's boxes in the list.
 *
 * Before the page's script runs (or without it) both show the choices the address carried in, as the server
 * drew them; a new tick then reaches neither, and a search keeps only what was carried (the screen as it was).
 * The tray's `data-coding-selection` is "server" until the script follows the form, then "live" (test hook).
 */

/** The coding form's input names: what actions/mrd.ts reads. */
const PRIMARY_INPUT = "primaryCodeId";
const SECONDARY_INPUT = "secondaryCodeIds";

function codingForm(formId: string): HTMLFormElement | null {
  const el = document.getElementById(formId);
  return el instanceof HTMLFormElement ? el : null;
}

/** The form's ticks, as the save will read them. */
function readSelection(form: HTMLFormElement): CodingSelection {
  const primary = form.querySelector<HTMLInputElement>(`input[name="${PRIMARY_INPUT}"]:checked`);
  const secondaries = Array.from(
    form.querySelectorAll<HTMLInputElement>(`input[name="${SECONDARY_INPUT}"]:checked`),
    (input) => Number(input.value)
  );
  return normaliseSelection(primary ? Number(primary.value) : null, secondaries);
}

/** The coding form's selection: as the server drew it, then every tick once the script runs. */
function useCodingSelection(formId: string, initial: CodingSelection): { selection: CodingSelection; live: boolean } {
  const [state, setState] = React.useState({ selection: initial, live: false });
  React.useEffect(() => {
    const form = codingForm(formId);
    if (!form) return;
    const update = () => setState({ selection: readSelection(form), live: true });
    update();
    form.addEventListener("change", update);
    return () => form.removeEventListener("change", update);
  }, [formId]);
  return state;
}

/** The search form's hidden fields: the choices so far, carried into the next search's address. */
export function CarrySelection({ formId, initial }: { formId: string; initial: CodingSelection }) {
  const { selection } = useCodingSelection(formId, initial);
  return (
    <>
      {selection.primary !== null && <input type="hidden" name={CARRY_PARAM.primary} value={selection.primary} />}
      {selection.secondaries.slice(0, MAX_CARRIED).map((id) => (
        <input key={id} type="hidden" name={CARRY_PARAM.secondary} value={id} />
      ))}
    </>
  );
}

export type TrayCode = { id: number; code: string; title: string; chapter: string };

/**
 * "Selected": what Save will code, in full, primary first. Remove unticks the code in the list (its primary and
 * secondary boxes both), then focus moves to the tray, as the row it was on is gone.
 */
export function SelectedTray({
  formId,
  initial,
  codes,
}: {
  formId: string;
  initial: CodingSelection;
  /** Every code the list offers (the carried ones and the search's), to name each chosen one. */
  codes: TrayCode[];
}) {
  const { selection, live } = useCodingSelection(formId, initial);
  const items = trayItems(selection, codes);
  const headingId = React.useId();
  const tray = React.useRef<HTMLElement>(null);

  const remove = (id: number) => {
    const form = codingForm(formId);
    if (!form) return;
    for (const input of form.querySelectorAll<HTMLInputElement>(
      `input[name="${PRIMARY_INPUT}"], input[name="${SECONDARY_INPUT}"]`
    )) {
      if (Number(input.value) !== id || !input.checked) continue;
      input.checked = false;
      // The way a click would tell the form, so every reader of the ticks (this tray, the search's carry) follows.
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    tray.current?.focus();
  };

  return (
    <section
      ref={tray}
      tabIndex={-1}
      aria-labelledby={headingId}
      data-coding-selection={live ? "live" : "server"}
      className="mt-[12px] rounded-control border border-line bg-surface-3 px-[14px] py-[12px]"
    >
      <h3 id={headingId} className="text-label font-semibold text-ink">
        Selected
      </h3>
      {items.length === 0 ? (
        <p className="mt-[4px] text-label text-ink-3">Nothing selected yet.</p>
      ) : (
        <ul className="mt-[6px] divide-y divide-line">
          {items.map(({ type, code }) => (
            <li
              key={`${type}-${code.id}`}
              data-selected-code={code.code}
              data-diagnosis-type={type}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-[10px] py-[8px] last:pb-0"
            >
              <span className="flex min-w-0 flex-wrap items-start gap-x-[8px] gap-y-[4px]">
                <DiagnosisTypeBadge type={type} aligned />
                <Code className="sm:min-w-[76px] sm:justify-center">{code.code}</Code>
                {/* In full: the title wraps, never cut short; the chapter under it. */}
                <span className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                  <span className="block text-label text-ink">{code.title}</span>
                  <span className="mt-[2px] block text-caption text-ink-3">{code.chapter}</span>
                </span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove ${code.code} ${code.title}`}
                onClick={() => remove(code.id)}
                className="-my-[4px] gap-[6px] px-[10px]"
              >
                <X size={14} strokeWidth={2} aria-hidden />
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
