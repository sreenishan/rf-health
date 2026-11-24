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
 *  2. One way back (D20): Waves 2 and 4 move their hand-built header "Back to
 *     …" buttons to Wave 3's shared BackLink. Same look (secondary md, the
 *     14px left arrow), same words and addresses; no screen keeps its own
 *     arrow link. (Wave 2's are also held by front-desk-consistency-rules.)
 *  3. D-45 on a bed's page (release step 3): the Vitals history draws Fever
 *     and Low SpO₂ through Wave 3's one renderer (HistoryReading with
 *     tempFlag / spo2Flag), as the doctor's chart and the nurse's table do;
 *     the bed page's own FlaggedReading copy is gone. bed-vitals-flags.spec
 *     holds the words and the data-vitals-flag hook in the browser.
 *  4. D12 (one format for waiting times, a follow-up after Waves 3 and 4):
 *     the casualty board's waits and Admission Requests' waits use fmtElapsed,
 *     so "139 h 34 m" reads "5 d 19 h" and "3h 40m" reads "3 h 40 m". The
 *     board's own waitLabel has no caller left and is gone.
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");

const APP = "src/app/(app)";
const ARRIVAL = `${APP}/emergency/new/page.tsx`;
const INTAKE_UI = `${APP}/emergency/_components/intake-ui.tsx`;
// The shared scheduling pieces moved out of the retired appointments folder (feedback Step 2).
const SCHEDULING_UI = "src/components/scheduling-ui.tsx";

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
  expect(arrival).toContain('import { FormFooter, PatientPicker } from "@/components/scheduling-ui";');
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

test("one way back: Waves 2 and 4 use the shared BackLink, with their words and addresses", () => {
  const backs: [string, string][] = [
    // The appointment screens were retired (feedback Step 2); the Calendar's event screens use the same BackLink.
    [`${APP}/calendar/new/page.tsx`, '<BackLink href="/calendar">Back to Calendar</BackLink>'],
    [`${APP}/patients/[id]/book-opd/page.tsx`, "<BackLink href={`/patients/${p.id}`}>Back to Patient Record</BackLink>"],
    [`${APP}/follow-ups/[id]/page.tsx`, '<BackLink href="/follow-ups">Back to Follow-ups</BackLink>'],
    [`${APP}/patients/new/page.tsx`, '<BackLink href="/patients">Back to Patients</BackLink>'],
    [`${APP}/admissions/[encounterId]/admit/page.tsx`, '<BackLink href="/admissions">Back to Requests</BackLink>'],
    [`${APP}/beds/[bedId]/page.tsx`, '<BackLink href="/beds">Back to Bed Board</BackLink>'],
    [`${APP}/surgeries/new/page.tsx`, "<BackLink href={`/patients/${selected.id}`}>Back to Patient Record</BackLink>"],
    [`${APP}/surgeries/new/page.tsx`, '<BackLink href="/surgeries">Back to Surgery List</BackLink>'],
    [`${APP}/surgeries/[id]/page.tsx`, '<BackLink href="/surgeries">Back to Surgery List</BackLink>'],
  ];
  for (const [file, back] of backs) {
    const src = read(file);
    expect(src, file).toContain('import { BackLink } from "@/components/back-link";');
    expect(src, file).toContain(back);
  }
  // Waves 2, 3 and 4 draw no arrow link of their own: the arrow lives in BackLink.
  const WAVES_2_TO_4 = /^src\/app\/\(app\)\/(patients|calendar\/(new|\[id\])|follow-ups|opd|account|emergency|nurse|doctor\/(consult|inpatients)|beds|admissions|surgeries)\//;
  for (const [file, src] of sources("src/app")) {
    if (WAVES_2_TO_4.test(file)) expect(src, `${file}: no hand-built back arrow`).not.toMatch(/<ArrowLeft size=\{14\}/);
  }
  const shared = read("src/components/back-link.tsx");
  expect(shared).toContain('<Link href={href} className={cn(buttonVariants({ variant: "secondary", size: "md" }), className)}>');
  expect(shared).toContain("<ArrowLeft size={14} strokeWidth={2} aria-hidden />");
});

test("D-45 on the bed page: one vitals-history renderer, HistoryReading, as on both charts", () => {
  const bed = read(`${APP}/beds/[bedId]/page.tsx`);
  expect(bed).toContain('import { HistoryReading, spo2Flag, tempFlag } from "../../doctor/_lib/vitals";');
  expect(bed).toContain("<HistoryReading value={v.temp} flag={tempFlag(v.temp)} />");
  expect(bed).toContain("<HistoryReading value={v.spo2} flag={spo2Flag(v.spo2)} />");
  expect(bed, "no local copy").not.toMatch(/function FlaggedReading\b|data-vitals-flag=/);
  // The renderer keeps the hook and the words the browser spec reads.
  const vitals = read(`${APP}/doctor/_lib/vitals.tsx`);
  expect(vitals).toMatch(/<span data-vitals-flag=\{flag\}/);
  const flags = read(`${APP}/doctor/_lib/vitals-flags.ts`);
  expect(flags).toContain('export const FEVER = "Fever";');
  expect(flags).toContain('export const LOW_SPO2 = "Low SpO₂";');
});

test("D12: the casualty board and Admission Requests say waits in the one duration format", () => {
  const board = read(`${APP}/emergency/_components/board-ui.tsx`);
  expect(board).toContain('import { cn, fmtDate, fmtElapsed, fmtTime } from "@/lib/utils";');
  expect(board.split("{fmtElapsed(r.minutes)}").length - 1, "the waiting and the seen row").toBe(2);
  expect(board).toContain("longest {fmtElapsed(longest)} since");
  expect(board).not.toContain("waitLabel");

  const requests = read(`${APP}/admissions/page.tsx`);
  expect(requests).toMatch(/function elapsed\(from: Date, now: Date\): string \{\s*return fmtElapsed\(\(now\.getTime\(\) - from\.getTime\(\)\) \/ 60_000\);\s*\}/);
  expect(requests, "no local 'h'/'d' format left").not.toMatch(/`\$\{h\}h |d \$\{String/);
  // Both callers of elapsed() stay: the Longest Wait figure and the Waiting column.
  expect(requests.split("elapsed(queue[0].advisedAt, now)").length - 1).toBe(1);
  expect(requests.split("{elapsed(r.advisedAt, now)}").length - 1).toBe(1);

  for (const [file, src] of sources()) expect(src, file).not.toMatch(/\bwaitLabel\b/);
});
