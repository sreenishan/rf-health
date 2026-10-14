import { templateSections, type ClinicalTemplate } from "@/lib/templates/types";
import { formatFieldValue, readFieldSnapshot } from "@/lib/templates/specialty-fields";

type ViewField = { key: string; label: string; span: number; text: string };

/**
 * Read-only render of a saved clinical note — used on the encounter timeline
 * and inside printed documents. Empty fields are omitted rather than shown as
 * blank rows, so a signed note reads like a note and not like a form.
 *
 * A note written with specialty fields reads them through the snapshot of the
 * definitions it was saved with, as a last section titled with the specialty's
 * name: whatever the specialty's fields have become since, including fields
 * since deactivated and a specialty since deactivated.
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
  const sections: { key: string; title: string; fields: ViewField[] }[] = templateSections(template, mode).map(
    (sec) => ({
      key: `t-${sec.title}`,
      title: sec.title,
      fields: sec.fields
        .filter((f) => payload[f.key])
        .map((f) => ({ key: f.key, label: f.label, span: f.span ?? 6, text: payload[f.key] })),
    })
  );

  const snapshot = readFieldSnapshot(payload);
  if (snapshot) {
    sections.push({
      key: "specialty-fields",
      title: snapshot.title,
      fields: snapshot.fields
        .filter((f) => payload[f.key])
        .map((f) => ({
          key: f.key,
          label: f.label,
          span: f.type === "textarea" ? 12 : f.type === "text" ? 6 : 4,
          text: formatFieldValue(f, payload[f.key]),
        })),
    });
  }

  const filled = sections.filter((sec) => sec.fields.length > 0);
  if (filled.length === 0) {
    return <p className="text-[12px] italic text-ink-3">No details recorded.</p>;
  }

  return (
    <div className={dense ? "space-y-2.5" : "space-y-3"}>
      {filled.map((section) => (
        <section key={section.key} className="avoid-break">
          <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
            {section.title}
          </h4>
          <dl className="grid grid-cols-12 gap-x-4 gap-y-1">
            {section.fields.map((f) => (
              <div
                key={f.key}
                // Full width on phones; the template's own spans from 768px and
                // always on paper (an A4 sheet is narrower than the breakpoint).
                className="col-span-12 md:[grid-column:var(--span)] print:[grid-column:var(--span)]"
                style={{ "--span": `span ${f.span} / span ${f.span}` } as React.CSSProperties}
              >
                <dt className="text-[10px] text-ink-3">{f.label}</dt>
                <dd className="whitespace-pre-wrap text-[12px] leading-snug text-ink">{f.text}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
