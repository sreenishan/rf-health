import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PrintButton } from "@/components/print-button";
import { Toaster } from "@/components/toaster";
import { readFlash } from "@/lib/flash";

/**
 * Printable documents render outside the app shell — no sidebar, no header.
 * The toolbar is .no-print, so what reaches the printer is only the document.
 */
export default async function PrintGroupLayout({ children }: { children: React.ReactNode }) {
  // Final bill and discharge land here, so their confirmation shows here too.
  const flash = await readFlash();
  return (
    <div className="min-h-screen bg-surface-3 py-4">
      <div className="no-print mx-auto mb-3 flex w-[210mm] items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-accent"
        >
          <ArrowLeft size={14} />
          Back to hospital system
        </Link>
        <PrintButton />
      </div>
      {children}
      <Toaster flash={flash} />
    </div>
  );
}
