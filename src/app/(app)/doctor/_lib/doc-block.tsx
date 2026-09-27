/**
 * A titled prose block on a printed clinical document (§7).
 *
 * `whole` keeps a short block intact on one page. A long narrative — a week's
 * course in hospital — is deliberately allowed to flow across the page break
 * instead, so the printer never leaves half a page blank to keep it together.
 * The global print stylesheet already keeps the heading with its first lines.
 */
export function DocBlock({
  title,
  children,
  whole = true,
}: {
  title: string;
  children: React.ReactNode;
  whole?: boolean;
}) {
  return (
    <section className={whole ? "avoid-break mt-3" : "mt-3"}>
      <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
        {title}
      </h3>
      <div className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-ink">
        {children}
      </div>
    </section>
  );
}
