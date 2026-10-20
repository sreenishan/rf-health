import { PrintButton } from "@/components/print-button";
import { PrintBackLink } from "@/components/print-return";
import { Toaster } from "@/components/toaster";
import { readFlash } from "@/lib/flash";
import { requireSignedIn } from "@/lib/auth";

/**
 * Printable documents render outside the app shell — no sidebar, no header.
 * The toolbar is .no-print, so what reaches the printer is only the document.
 */
export default async function PrintGroupLayout({ children }: { children: React.ReactNode }) {
  // Final bill and discharge land here, so their confirmation shows here too.
  // Printed documents carry patient data: signed-in users only (and not while
  // a password someone else chose is still to be changed).
  const user = await requireSignedIn();
  const flash = await readFlash();
  return (
    <div className="min-h-screen bg-surface-3 py-4">
      <div className="no-print mx-auto mb-3 flex w-full max-w-[210mm] items-center justify-between px-[16px] sm:px-0">
        {/* Back to the screen that opened this document (UI-12), when this
            role may open it, else "/". */}
        <PrintBackLink role={user.role} />
        <PrintButton />
      </div>
      {/* The sheet is true A4 width. On a phone it scrolls sideways inside this
          box rather than widening the whole page; on paper nothing clips. */}
      <div className="overflow-x-auto print:overflow-visible">{children}</div>
      <Toaster flash={flash} />
    </div>
  );
}
