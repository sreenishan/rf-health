"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { printWithRecord } from "@/components/print-recorder";

/**
 * The print toolbar's Print button. On a page that keeps a print log (a
 * consent form, OD-13: <RecordPrint /> in @/components/print-recorder) the
 * print is logged first; on every other page it prints as before. "Save as
 * PDF" is the browser's own choice in the same dialog (OD-4).
 */
export function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <Button onClick={() => void printWithRecord()} className="no-print">
      <Printer size={13} strokeWidth={2} />
      {label}
    </Button>
  );
}
