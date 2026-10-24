import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * The cross-wave follow-ups made when Waves 2, 3 and 4 came together (the
 * decision sheet's release steps 2 and 3, "with Wave 2 in"), read from the
 * source. Presentation only; no server, no browser. Each screen's own spec
 * holds its behaviour.
 *
 *  1. Casualty Arrival ends on the booking forms' FormFooter (Wave 2) instead
 *     of its own copy, and the scheduling layer's pieces with no caller left
 *     (Figure, FigureRule, StepTitle) are gone. The picker step is Wave 2's
 *     PatientPicker, titled "Patient" (D23: no "1 · Patient").
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");

const APP = "src/app/(app)";
const ARRIVAL = `${APP}/emergency/new/page.tsx`;
const INTAKE_UI = `${APP}/emergency/_components/intake-ui.tsx`;
const SCHEDULING_UI = `${APP}/appointments/_lib/scheduling-ui.tsx`;

/** Every .ts and .tsx file under src/, as [path, source]. */
function sources(dir = "src"): [string, string][] {
  return fs.readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return sources(rel);
    return /\.tsx?$/.test(e.name) ? [[rel, read(rel)] as [string, string]] : [];
  });
}

test("Casualty Arrival ends on the shared FormFooter; the scheduling layer keeps no dead pieces", () => {
  const arrival = read(ARRIVAL);
  expect(arrival).toContain('import { FormFooter, PatientPicker } from "../../appointments/_lib/scheduling-ui";');
  expect(arrival).toMatch(/<FormFooter\s+action=\{\s*<SubmitButton size="lg" className="w-full sm:w-auto">/);
  expect(arrival).not.toContain("ArrivalFooter");
  expect(read(INTAKE_UI), "the intake's own footer copy is gone").not.toMatch(/function ArrivalFooter\b/);

  const scheduling = read(SCHEDULING_UI);
  expect(scheduling).not.toMatch(/export function (Figure|FigureRule|StepTitle)\b/);
  expect(scheduling).toMatch(/export function FormFooter\(/);
  // The picker titles its step "Patient" (Panel title), never a numbered head.
  expect(scheduling).toMatch(/<Panel[\s\S]{0,120}title="Patient"/);
  for (const [file, src] of sources()) {
    expect(src, `${file}: no caller of the removed pieces`).not.toMatch(
      /import \{[^}]*\b(Figure|FigureRule|StepTitle)\b[^}]*\} from "[^"]*scheduling-ui"/
    );
    expect(src, `${file}: no numbered step head`).not.toMatch(/<StepTitle\b/);
  }
});
