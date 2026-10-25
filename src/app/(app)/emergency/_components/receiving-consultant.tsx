"use client";

import * as React from "react";
import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Panel } from "@/components/ui/panel";

/**
 * The receiving consultant on Casualty Arrival, chosen on the page (D-35,
 * owner decision C; UI-13, CD-3). Every consultant who can receive the patient
 * is a radio input (`consultantId`) in the arrival form itself, grouped by
 * department; the department chips only narrow what is shown. Nothing reloads
 * and nothing goes into the address, so the acuity and the complaint typed
 * above are never lost, and triage stays the first step.
 *
 * Nothing is chosen until someone chooses (the group is `required`), unless
 * the page was sent back from a refused arrival with the consultant it had
 * (`initialId`). Without JavaScript every department shows and the radios
 * still work.
 *
 * The consultant chosen is shared with the form's closing sentence through a
 * context (ArrivalSentence), so the sentence names who will receive the
 * patient.
 *
 * Test hooks: `input[name="consultantId"]` radios, each inside its `<label>`
 * card with the name in `[data-consultant-name]`; the chips in the group named
 * "Department" (buttons with aria-pressed, "All departments" first); the
 * choice named in the panel header's `[data-receiving-consultant]`.
 */

/** A consultant who can receive the patient: in an active specialty, as the page read them. */
export type Receiver = { id: number; name: string; qualification: string; department: string };

type Choice = { chosen: Receiver | undefined; choose: (id: number) => void };

const ChoiceContext = React.createContext<Choice>({ chosen: undefined, choose: () => {} });

/** Holds the consultant chosen for the part of the form that reads it (the panel and the closing sentence). */
export function ReceivingConsultantChoice({
  receivers,
  initialId,
  children,
}: {
  receivers: Receiver[];
  initialId: number | undefined;
  children: React.ReactNode;
}) {
  const [chosenId, setChosenId] = React.useState<number | undefined>(initialId);
  const chosen = receivers.find((r) => r.id === chosenId);
  const value = React.useMemo(() => ({ chosen, choose: setChosenId }), [chosen]);
  return <ChoiceContext.Provider value={value}>{children}</ChoiceContext.Provider>;
}

/** A department chip: the rounded look of the shared FilterChips, as a toggle button (it filters, it never navigates). */
function chip(pressed: boolean) {
  return cn(
    "inline-flex h-[30px] items-center gap-[6px] whitespace-nowrap rounded-full border px-[11px] text-label motion-safe:transition-colors pointer-coarse:h-[36px]",
    pressed
      ? "border-accent-border bg-accent-soft font-semibold text-accent"
      : "border-line bg-surface text-ink-2 hover:border-line-2 hover:bg-surface-3 hover:text-ink active:bg-surface-2"
  );
}

/**
 * The Receiving Consultant step. "All departments" shows every department's
 * consultants under its name; a department chip shows that department alone.
 * A consultant already chosen in another department stays chosen (the header
 * names them), and the department shown always comes first in the form, so
 * the browser's "choose one" prompt lands on a consultant on screen.
 */
export function ReceivingConsultantPanel({
  departments,
  receivers,
}: {
  departments: string[];
  receivers: Receiver[];
}) {
  const { chosen, choose } = React.useContext(ChoiceContext);
  const [shown, setShown] = React.useState<string | null>(null);
  // The department shown first, then the rest (hidden), so the radio group's first input is on screen.
  const order = shown === null ? departments : [shown, ...departments.filter((d) => d !== shown)];

  return (
    <Panel
      className="mb-[20px]"
      title="Receiving Consultant"
      actions={
        <span data-receiving-consultant className="text-label text-ink-3">
          {chosen ? `${chosen.name}, ${chosen.department}` : "No consultant chosen"}
        </span>
      }
    >
      <div role="group" aria-label="Department" className="mb-[16px] flex flex-wrap gap-[6px]">
        {[null, ...departments].map((d) => (
          <button
            key={d ?? "all"}
            type="button"
            aria-pressed={shown === d}
            onClick={() => setShown(d)}
            className={chip(shown === d)}
          >
            {d ?? "All departments"}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-[16px]">
        {order.map((d) => (
          <fieldset key={d} hidden={shown !== null && d !== shown} className="min-w-0">
            <legend className={cn("microlabel mb-[8px]", shown !== null && "sr-only")}>{d}</legend>
            <ul className="grid grid-cols-1 gap-[8px] min-[480px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {receivers
                .filter((c) => c.department === d)
                .map((c) => {
                  const active = chosen?.id === c.id;
                  return (
                    <li key={c.id} className="min-w-0">
                      <label className="block min-w-0">
                        <input
                          type="radio"
                          name="consultantId"
                          value={c.id}
                          required
                          checked={active}
                          onChange={() => choose(c.id)}
                          className="peer sr-only"
                        />
                        <span
                          className={cn(
                            "flex min-w-0 cursor-pointer items-center gap-[10px] rounded-control border px-[12px] py-[9px] motion-safe:transition-colors",
                            active
                              ? "border-accent bg-accent-soft shadow-[inset_0_0_0_1px_var(--color-accent)]"
                              : "border-line-2 bg-surface shadow-card hover:border-control-border hover:bg-surface-3",
                            "peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent"
                          )}
                        >
                          {/* Name and qualification wrap, never cut: the tile has no title to carry the rest. */}
                          <span className="min-w-0 flex-1">
                            <span
                              data-consultant-name
                              className={cn("block break-words text-body font-semibold", active ? "text-accent" : "text-ink")}
                            >
                              {c.name}
                            </span>
                            <span className="block break-words text-caption text-ink-3">{c.qualification}</span>
                          </span>
                          {/* The chosen consultant: a tick as well as the accent ground. */}
                          {active && (
                            <CheckCircle2 size={16} strokeWidth={2} aria-hidden className="shrink-0 text-accent" />
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
            </ul>
          </fieldset>
        ))}
      </div>
    </Panel>
  );
}

/** The form's closing sentence: what registering does, naming the consultant chosen, or asking for one. */
export function ArrivalSentence({ patientName, status }: { patientName: string; status: string }) {
  const { chosen } = React.useContext(ChoiceContext);
  return chosen ? (
    <p>
      Registering the arrival opens an OPD encounter for{" "}
      <span className="font-semibold text-ink">{patientName}</span> under{" "}
      <span className="font-semibold text-ink">{chosen.name}</span> at{" "}
      <span className="font-semibold text-ink">{status}</span>, and places them on the casualty board by acuity.
    </p>
  ) : (
    <p>
      Choose the receiving consultant for <span className="font-semibold text-ink">{patientName}</span> before
      registering the arrival.
    </p>
  );
}
