import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { IOP_METHODS, NOTES_MAX, VA_OPTIONS, powerText, type RefractionValues } from "@/lib/refraction";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

/**
 * The refraction form's fields and the read-only summary of a recorded
 * refraction (Specialty EMR Phase 3, migration 0021): right eye (OD) and left
 * eye (OS) side by side on the 12-column grid, a measurement per row. Every
 * field starts empty (owner decision: nothing clinical is filled in for the
 * clinician); a value not measured is left empty. recordRefraction checks
 * every value again (`readRefraction` in @/lib/refraction).
 */

/** Field hands its label's id (and any hint's id) to its child: pass them on to the select, or the label names nothing. */
function VaSelect({ name, ...aria }: { name: string; id?: string; "aria-describedby"?: string }) {
  return (
    <Select name={name} defaultValue="" {...aria}>
      <option value="">Select…</option>
      {VA_OPTIONS.map((v) => (
        <option key={v} value={v}>
          {v}
        </option>
      ))}
    </Select>
  );
}

const EYE = [
  { prefix: "od", label: "Right Eye (OD)" },
  { prefix: "os", label: "Left Eye (OS)" },
] as const;

/** The fields the queue's form and the consultation's form post (names as `readRefraction` reads them). */
export function RefractionFields() {
  return (
    <div className="space-y-[18px]">
      <section>
        <h3 className="mb-[10px] text-micro font-semibold uppercase tracking-wide text-ink-3">Visual Acuity</h3>
        <FieldGrid>
          {(["unaided_va", "pinhole_va", "bcva"] as const).flatMap((k) =>
            EYE.map((e) => (
              <Field
                key={`${e.prefix}_${k}`}
                label={`${k === "unaided_va" ? "Unaided VA" : k === "pinhole_va" ? "Pinhole VA" : "Best Corrected VA"}, ${e.label}`}
                span={6}
              >
                <VaSelect name={`${e.prefix}_${k}`} />
              </Field>
            ))
          )}
        </FieldGrid>
      </section>
      <section>
        <h3 className="mb-[10px] text-micro font-semibold uppercase tracking-wide text-ink-3">Refraction</h3>
        <FieldGrid>
          {EYE.map((e) => (
            <Field key={`${e.prefix}_sphere`} label={`Sphere (D), ${e.label}`} span={6} hint="Signed, in steps of 0.25. Optional.">
              <Input name={`${e.prefix}_sphere`} autoComplete="off" className={PROMPT_PLACEHOLDER} placeholder="Signed power" />
            </Field>
          ))}
          {EYE.map((e) => (
            <Field key={`${e.prefix}_cylinder`} label={`Cylinder (D), ${e.label}`} span={6} hint="Signed, in steps of 0.25. Optional.">
              <Input name={`${e.prefix}_cylinder`} autoComplete="off" className={PROMPT_PLACEHOLDER} placeholder="Signed power" />
            </Field>
          ))}
          {EYE.map((e) => (
            <Field key={`${e.prefix}_axis`} label={`Axis (degrees), ${e.label}`} span={6} hint="0 to 180; needed with a cylinder.">
              <Input name={`${e.prefix}_axis`} type="number" inputMode="numeric" min={0} max={180} step={1} />
            </Field>
          ))}
          {EYE.map((e) => (
            <Field key={`${e.prefix}_add`} label={`Near Add (D), ${e.label}`} span={6} hint="0 to +4.00, in steps of 0.25. Optional.">
              <Input name={`${e.prefix}_add`} autoComplete="off" className={PROMPT_PLACEHOLDER} placeholder="Power" />
            </Field>
          ))}
        </FieldGrid>
      </section>
      <section>
        <h3 className="mb-[10px] text-micro font-semibold uppercase tracking-wide text-ink-3">Intraocular Pressure</h3>
        <FieldGrid>
          <Field label="IOP (mmHg), Right Eye (OD)" span={6}>
            <Input name="iop_od" type="number" inputMode="numeric" min={0} max={80} step={1} />
          </Field>
          <Field label="IOP (mmHg), Left Eye (OS)" span={6}>
            <Input name="iop_os" type="number" inputMode="numeric" min={0} max={80} step={1} />
          </Field>
          <Field label="IOP Method" span={6}>
            <Select name="iop_method" defaultValue="">
              <option value="">Select…</option>
              {IOP_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Notes" span={12} hint={`Optional. Up to ${NOTES_MAX} characters.`}>
            <Textarea
              name="notes"
              rows={2}
              maxLength={NOTES_MAX}
              className={PROMPT_PLACEHOLDER}
              placeholder="Cooperation, drops instilled, anything the doctor should know"
            />
          </Field>
        </FieldGrid>
      </section>
    </div>
  );
}

/** A recorded refraction, read-only: one row per measurement, the right eye beside the left. */
export function RefractionSummary({ r }: { r: RefractionValues }) {
  const rows: { label: string; od: string | number | null; os: string | number | null }[] = [
    { label: "Unaided VA", od: r.odUnaidedVa, os: r.osUnaidedVa },
    { label: "Pinhole VA", od: r.odPinholeVa, os: r.osPinholeVa },
    { label: "Sphere (D)", od: powerText(r.odSphere), os: powerText(r.osSphere) },
    { label: "Cylinder (D)", od: powerText(r.odCylinder), os: powerText(r.osCylinder) },
    { label: "Axis (degrees)", od: r.odAxis, os: r.osAxis },
    { label: "Near Add (D)", od: powerText(r.odAdd), os: powerText(r.osAdd) },
    { label: "Best Corrected VA", od: r.odBcva, os: r.osBcva },
    { label: "IOP (mmHg)", od: r.iopOd, os: r.iopOs },
  ].filter((x) => x.od !== null || x.os !== null);
  return (
    <div className="px-gutter-sm py-[12px] sm:px-gutter" data-refraction-summary>
      <table className="w-full border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-line text-left text-micro uppercase tracking-wide text-ink-3">
            <th scope="col" className="py-[6px] pr-[12px] font-semibold">
              Measurement
            </th>
            <th scope="col" className="py-[6px] pr-[12px] font-semibold">
              Right Eye (OD)
            </th>
            <th scope="col" className="py-[6px] font-semibold">
              Left Eye (OS)
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.label} className="border-b border-line last:border-b-0">
              <th scope="row" className="py-[6px] pr-[12px] text-left font-medium text-ink-2">
                {x.label}
              </th>
              <td className="tnum py-[6px] pr-[12px] text-ink">{x.od ?? "—"}</td>
              <td className="tnum py-[6px] text-ink">{x.os ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(r.iopMethod || r.notes) && (
        <p className="mt-[8px] text-caption text-ink-2">
          {r.iopMethod ? `IOP by ${r.iopMethod}.` : ""}
          {r.iopMethod && r.notes ? " " : ""}
          {r.notes}
        </p>
      )}
    </div>
  );
}
