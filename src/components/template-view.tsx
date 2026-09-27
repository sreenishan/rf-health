import { templateSections, type ClinicalTemplate } from "@/lib/templates/types";

/**
 * Read-only render of a saved clinical note — used on the encounter timeline
 * and inside printed documents. Empty fields are omitted rather than shown as
 * blank rows, so a signed note reads like a note and not like a form.
 */
export function TemplateView({
  template,
  payload,
  mode = "consult",
  dense = false,
}: {
  template: ClinicalTemplate;
  payload: Record<string, string>;
  mode?: "consult" | "round";
  dense?: boolean;
}) {
  const sections = templateSections(template, mode).filter((sec) =>
    sec.fields.some((f) => payload[f.key])
  );

  if (sections.length === 0) {
    return <p className="text-[12px] italic text-ink-3">No details recorded.</p>;
  }

  return (
    <div className={dense ? "space-y-2.5" : "space-y-3"}>
      {sections.map((section) => (
        <section key={section.title} className="avoid-break">
          <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
            {section.title}
          </h4>
          <dl className="grid grid-cols-12 gap-x-4 gap-y-1">
            {section.fields
              .filter((f) => payload[f.key])
              .map((f) => (
                <div
                  key={f.key}
                  // Full width on phones; the template's own spans from 768px and
                  // always on paper (an A4 sheet is narrower than the breakpoint).
                  className="col-span-12 md:[grid-column:var(--span)] print:[grid-column:var(--span)]"
                  style={{ "--span": `span ${f.span ?? 6} / span ${f.span ?? 6}` } as React.CSSProperties}
                >
                  <dt className="text-[10px] text-ink-3">{f.label}</dt>
                  <dd className="whitespace-pre-wrap text-[12px] leading-snug text-ink">
                    {payload[f.key]}
                  </dd>
                </div>
              ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
