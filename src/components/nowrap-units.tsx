import * as React from "react";
import { fmtDate, fmtTime } from "@/lib/utils";

/**
 * Values that must not break mid-unit on a figure card or in a narrow cell. Each renders the same text as the
 * plain string it replaces (tests read the text), only grouped into no-wrap units, so a narrow line breaks
 * between units, never inside one: "24 Oct 2026," then "7:13 am", never "7:13" then "am".
 *
 * Server-compatible: no "use client", no hooks.
 */

/** "24 Oct 2026, 7:13 am" (fmtDateTime's text), as a date unit and a time unit. */
export function DateTimeUnits({ at }: { at: Date | null | undefined }) {
  if (!at) return <>{fmtDate(at)}</>;
  return (
    <>
      <span className="whitespace-nowrap">{fmtDate(at)},</span> <span className="whitespace-nowrap">{fmtTime(at)}</span>
    </>
  );
}

/**
 * "24 Oct 2026 · 5:45 pm", or "30 Sept 2026 · Dr. Ramesh Varma": a date, a dot and what follows. The dot stays
 * with the date, so a wrapped line never starts with it.
 */
export function DateDotUnits({ at, then }: { at: Date | null | undefined; then?: React.ReactNode }) {
  return (
    <>
      <span className="whitespace-nowrap">
        {fmtDate(at)}
        {then ? " ·" : ""}
      </span>
      {then ? <> {typeof then === "string" ? <HeldName name={then} /> : then}</> : null}
    </>
  );
}

/** A time ("5:45 pm") as one unit. */
export function TimeUnit({ at }: { at: Date | null | undefined }) {
  return <span className="whitespace-nowrap">{fmtTime(at)}</span>;
}

/**
 * A name with a title ("Dr. Anitha Reddy"): the title and the next word are one unit, so a narrow line never
 * ends on "Dr.". The text is unchanged.
 */
export function HeldName({ name }: { name: string }) {
  const m = /^(\S+\.)\s+(\S+)([\s\S]*)$/.exec(name);
  if (!m) return <>{name}</>;
  return (
    <>
      <span className="whitespace-nowrap">
        {m[1]} {m[2]}
      </span>
      {m[3]}
    </>
  );
}

/**
 * A reference number ("RFH/PA/2026/00004", "LAB/2026/00087"): the same text, free to break only after a "/" (a
 * <wbr> after each), so a narrow table cell takes it on two lines at a separator instead of growing a column.
 * Put it in a box that wraps (not a no-wrap one): its parts hold no space, so it breaks only at a "/". `sep`
 * names another separator: a batch number ("PTZ-2026-07-AX99183-B") breaks after a "-".
 *
 * `whole`: inside a stacked table's card (an `@container`), the number stays on one line once the card is 860px
 * or wider (every laptop window at the default rail), and may break after a "/" only in a narrower card (a 768
 * tablet, the 1024 and 1152 windows with the labelled rail kept open), where the column could not hold it whole.
 * The <wbr>s themselves are taken out there (display: none): Chromium breaks at a <wbr> even under nowrap.
 */
export function RefUnits({ value, whole = false, sep = "/" }: { value: string; whole?: boolean; sep?: "/" | "-" }) {
  const parts = value.split(sep);
  const text = parts.map((p, i) => (
    <React.Fragment key={i}>
      {p}
      {i < parts.length - 1 && (
        <>
          {sep}
          <wbr className={whole ? "@min-[860px]:hidden" : undefined} />
        </>
      )}
    </React.Fragment>
  ));
  return whole ? <span className="@min-[860px]:whitespace-nowrap">{text}</span> : <>{text}</>;
}
