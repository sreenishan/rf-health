"use client";

import { useEffect } from "react";
import { SUBMISSION_FIELD, newSubmissionToken } from "@/lib/submission-token";

/**
 * Printing a document that keeps a print log (OD-13: the consent forms). The
 * print page mounts <RecordPrint action={...} fields={...} />, and the print
 * toolbar's Print button (PrintButton) calls `recordPrint()` before the
 * browser's print dialog: the page's server action logs one "printed" event.
 * Opening, prefetching or refreshing the page writes nothing (a GET has no side
 * effects); only a print does. A print started from the browser's own menu or
 * Ctrl+P is logged too, through the window's beforeprint event.
 *
 * Each print carries a fresh one-time token (@/lib/submission-token), so a
 * request the network sends twice is logged once. A failed log never stops the
 * print: the paper matters more than the log line.
 */

type Recorder = () => Promise<void>;

/** The mounted page's recorder; null on a page with no print log. */
let current: Recorder | null = null;
/** Set while the Print button's own print runs, so beforeprint does not log it a second time. */
let fromButton = false;

export function RecordPrint({
  action,
  fields,
}: {
  action: (fd: FormData) => Promise<void>;
  fields: Record<string, string>;
}) {
  const key = JSON.stringify(fields);
  useEffect(() => {
    const record: Recorder = async () => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(JSON.parse(key) as Record<string, string>)) fd.set(k, v);
      fd.set(SUBMISSION_FIELD, newSubmissionToken());
      await action(fd);
    };
    current = record;
    const onBeforePrint = () => {
      if (!fromButton) void record().catch(() => {});
    };
    window.addEventListener("beforeprint", onBeforePrint);
    return () => {
      window.removeEventListener("beforeprint", onBeforePrint);
      if (current === record) current = null;
    };
  }, [action, key]);
  return null;
}

/** Log the print (when the page keeps a log), then open the browser's print dialog. */
export async function printWithRecord(): Promise<void> {
  const record = current;
  if (record) {
    try {
      await record();
    } catch {
      // Print anyway.
    }
  }
  fromButton = true;
  try {
    window.print();
  } finally {
    fromButton = false;
  }
}
