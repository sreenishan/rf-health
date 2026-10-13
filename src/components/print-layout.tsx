import { db, hospitalProfile } from "@/lib/db";
import { HOSPITAL } from "@/lib/constants";
import { PrintPageNumbers } from "@/components/print-page-numbers";
import type { Consultant } from "@/lib/db";

/**
 * The single letterhead every printed document renders through (§7).
 * Reads `hospital_profile` from the database — swapping the client's real logo
 * into /public/logo.png and editing the profile row is the only change needed
 * to re-brand all three documents.
 */
export async function PrintLayout({
  docTitle,
  meta,
  children,
  footerNote,
}: {
  docTitle: string;
  /** Right-aligned document identity: bill no, date, UHID, etc. */
  meta?: { label: string; value: string }[];
  children: React.ReactNode;
  footerNote?: string;
}) {
  const [profile] = await db.select().from(hospitalProfile).limit(1);
  const h = profile ?? {
    name: HOSPITAL.name,
    address: HOSPITAL.address,
    phone: HOSPITAL.phone,
    email: HOSPITAL.email,
    logoUrl: HOSPITAL.logoUrl,
    regNo: HOSPITAL.regNo,
    gstin: HOSPITAL.gstin,
  };

  return (
    <div className="print-root print-sheet text-ink">
      {/* ── Letterhead ─────────────────────────────────────────────────── */}
      <header className="letterhead avoid-break">
        <div className="flex items-start gap-3 pb-2.5">
          {h.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={h.logoUrl}
              alt=""
              width={54}
              height={54}
              className="h-[54px] w-[54px] shrink-0 object-contain"
            />
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-[19px] font-bold leading-tight tracking-tight text-ink">
              {h.name}
            </h1>
            <p className="text-[10px] leading-snug text-ink-2">{h.address}</p>
            <p className="text-[10px] leading-snug text-ink-2">
              Tel {h.phone} &nbsp;·&nbsp; {h.email}
            </p>
            <p className="text-[9px] leading-snug text-ink-3">
              Regn. No. {h.regNo} &nbsp;·&nbsp; GSTIN {h.gstin}
            </p>
          </div>
        </div>

        <div className="border-t-2 border-b border-ink pb-1 pt-1">
          <div className="flex items-baseline justify-between gap-4">
            {/* Never let the document's own name wrap — a bill with five meta
                fields would otherwise squeeze "FINAL BILL" onto two lines. */}
            <h2 className="doc-section-title shrink-0 whitespace-nowrap text-[13px] font-bold uppercase tracking-[0.12em]">
              {docTitle}
            </h2>
            {meta && meta.length > 0 && (
              <dl className="flex flex-wrap justify-end gap-x-4 text-[10px] text-ink-2">
                {meta.map((m) => (
                  <div key={m.label} className="whitespace-nowrap">
                    <dt className="inline text-ink-3">{m.label}: </dt>
                    <dd className="inline font-semibold text-ink tnum">{m.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>
      </header>

      {/* ── Document body ──────────────────────────────────────────────── */}
      <main className="pt-3">{children}</main>

      {/* Repeats on every printed page in Chrome. */}
      <footer className="print-footer">
        <div className="flex justify-between gap-4">
          <span>
            {h.name} · {h.phone}
          </span>
          <span>{footerNote ?? "This is a computer-generated document."}</span>
        </div>
      </footer>

      {/* "Page N of M" in the gutter the footer reserves on its right. Must sit
          outside the footer: that box is `position: fixed`, so anything inside
          it repeats identically on every sheet and could never count. */}
      <PrintPageNumbers />
    </div>
  );
}

/**
 * Consultant attestation for the prescription and discharge summary (§7).
 *
 * `signedBy` is the electronic signature of the document's clinical note: who
 * actually signed it (the login on the note, with a registration number when
 * that login is a consultant's), which need not be the consultant of record.
 * It prints beside the consultant's block, never in place of it.
 */
export function SignatureBlock({
  consultant,
  caption = "Consultant",
  signedBy,
}: {
  consultant: Pick<Consultant, "name" | "qualification" | "regNo" | "department">;
  caption?: string;
  signedBy?: string;
}) {
  return (
    <div className="sig-block avoid-break mt-10 flex items-end justify-end gap-6">
      {signedBy && (
        <p data-signature="signer" className="min-w-0 flex-1 text-[10px] leading-snug text-ink-2">
          {signedBy}
        </p>
      )}
      <div data-signature="consultant" className="w-[62mm] shrink-0 text-right">
        <div className="h-[16mm]" />
        <div className="border-t border-ink pt-1">
          <p className="text-[11px] font-semibold leading-tight">{consultant.name}</p>
          <p className="text-[10px] leading-tight text-ink-2">{consultant.qualification}</p>
          <p className="text-[10px] leading-tight text-ink-2">{consultant.department}</p>
          <p className="text-[10px] leading-tight text-ink-2">Reg. No. {consultant.regNo}</p>
          <p className="mt-0.5 text-[9px] uppercase tracking-wide text-ink-3">{caption}</p>
        </div>
      </div>
    </div>
  );
}

/** Labelled block used across all three documents for patient identity strips. */
export function DocFieldRow({
  fields,
  cols = 4,
}: {
  fields: { label: string; value: React.ReactNode }[];
  cols?: number;
}) {
  return (
    <div
      className="avoid-break grid gap-x-4 gap-y-1.5 border-b border-line pb-2.5"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {fields.map((f) => (
        <div key={f.label}>
          <div className="text-[9px] uppercase tracking-wide text-ink-3">{f.label}</div>
          <div className="text-[11px] font-medium leading-snug text-ink">{f.value}</div>
        </div>
      ))}
    </div>
  );
}
