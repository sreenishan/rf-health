import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ARRIVAL_MODES, TRIAGE_LEVELS } from "../src/lib/constants";

/**
 * Casualty Arrival and the casualty board, read from the source (no server,
 * no browser), for the approved changes of Wave 3:
 *
 *  - D-35 (owner decision C; UI-13, CD-3): the receiving consultant is a radio
 *    input of the arrival form, chosen on the page; the department chips are
 *    buttons that only filter (never links that reload the page and drop what
 *    was typed); nobody is chosen unless the page was sent back with one.
 *  - CR-P1 (with D-35): the arrival mode starts empty, and the action refuses a
 *    mode not on the list instead of recording a walk-in.
 *  - D-41 (Approved A): the board names every acuity in full; "Red · now" is
 *    gone, and waiting is said in words.
 *
 * The browser side is tests/casualty-arrival-choice.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const PAGE = "src/app/(app)/emergency/new/page.tsx";
const CHOICE = "src/app/(app)/emergency/_components/receiving-consultant.tsx";
const BOARD_UI = "src/app/(app)/emergency/_components/board-ui.tsx";

function registerAction(): string {
  const actions = read("src/app/actions/scheduling.ts");
  const start = actions.indexOf("export async function registerCasualtyArrival(");
  expect(start, "registerCasualtyArrival").toBeGreaterThan(-1);
  const next = actions.indexOf("\nexport ", start + 1);
  return actions.slice(start, next === -1 ? undefined : next);
}

test.describe("Casualty Arrival: the consultant chosen on the page (D-35)", () => {
  test("the consultants are radio inputs of the form, required, chosen only by the user or a refusal's return", () => {
    const choice = read(CHOICE);
    expect(choice.startsWith('"use client";')).toBe(true);
    expect(choice).toMatch(/type="radio"\s+name="consultantId"/);
    expect(choice).toMatch(/name="consultantId"[\s\S]{0,120}required/);
    // The choice starts from the page's initialId only (a refused arrival's consultant), never the first one listed.
    expect(choice).toContain("React.useState<number | undefined>(initialId)");
    // The department chips filter on the page: buttons, never links or a submit.
    expect(choice).toMatch(/<button\s+key=\{d \?\? "all"\}\s+type="button"/);
    expect(choice).not.toContain("next/link");
    expect(choice).not.toContain("withParams");
  });

  test("the page sends no consultant of its own and links no department or consultant", () => {
    const page = read(PAGE);
    expect(page).not.toMatch(/type="hidden" name="consultantId"/);
    expect(page).not.toContain('href={withParams("/emergency/new"');
    expect(page).not.toContain("inDept[0]");
    // Only a consultant the page was sent back with is chosen again.
    expect(page).toContain("const byId = receivers.find((c) => String(c.id) === (sp.consultantId ?? \"\"));");
    expect(page).toContain("<ReceivingConsultantChoice receivers={receivers} initialId={byId?.id}>");
    // Triage stays the first step: the acuity comes before the consultant in the form.
    expect(page.indexOf("<AcuityChoice")).toBeGreaterThan(-1);
    expect(page.indexOf("<AcuityChoice")).toBeLessThan(page.indexOf("<ReceivingConsultantPanel"));
    // The carried state never holds the complaint (D-21, unchanged).
    const carry = page.slice(page.indexOf("const carry = {"), page.indexOf("};", page.indexOf("const carry = {")));
    expect(carry).toContain("consultantId: byId?.id,");
    expect(carry).not.toMatch(/^\s*complaint\b/m);
  });

  test("the payer default is unchanged: the owner's choice is still open", () => {
    const page = read(PAGE);
    expect(page).toContain('const defaultPayer = payers.find((p) => p.type === "cash") ?? payers[0];');
    expect(page).toContain('<Select name="payerId" required defaultValue={String(defaultPayer.id)}>');
  });
});

test.describe("Casualty Arrival: no arrival mode by default, none off the list (CR-P1)", () => {
  test("the select starts on an empty, disabled prompt and is required", () => {
    const page = read(PAGE);
    expect(page).toContain('<Select name="arrivalMode" required defaultValue="">');
    expect(page).toMatch(/<option value="" disabled>\s*Choose how the patient arrived…\s*<\/option>/);
    expect(page).not.toContain("defaultValue={ARRIVAL_MODES[0]}");
  });

  test("the action refuses a mode not on the list, before anything is written, and never falls back to Walk-in", () => {
    const action = registerAction();
    expect(action).not.toContain("?? ARRIVAL_MODES[0]");
    expect(action).toContain(
      "const arrivalMode = (ARRIVAL_MODES as readonly string[]).find((m) => m === arrivalModeRaw);"
    );
    expect(action).toContain("if (!arrivalMode) return backToIntake();");
    // Refused before the transaction opens the encounter.
    expect(action.indexOf("if (!arrivalMode) return backToIntake();")).toBeLessThan(action.indexOf("db.transaction("));
    // Still exactly one way back to the intake (D-21).
    expect(action.split("redirect(back)")).toHaveLength(2);
  });

  test("the list itself is unchanged", () => {
    expect([...ARRIVAL_MODES]).toEqual(["Walk-in", "Ambulance", "Referred", "Police case"]);
  });
});

test.describe("Casualty board: one acuity label (D-41)", () => {
  test("every level is named in full and the board has no 'Red · now'", () => {
    expect(TRIAGE_LEVELS.map((l) => l.label)).toEqual(["Red: immediate", "Amber: urgent", "Green: standard"]);
    const board = read(BOARD_UI);
    expect(board).not.toContain("· now");
    expect(board).not.toContain('label.split(": ")[0]');
    // The pill prints the level's full label.
    expect(board).toMatch(/<StatusPill tone=\{meta\.tone\}[^>]*>\s*\{meta\.label\}\s*<\/StatusPill>/);
    // Waiting is said in words beside the wait, in the one duration format (D12: "5 d 19 h", not "139 h 34 m").
    expect(board).toMatch(/data-waiting[\s\S]{0,400}>\s*Waiting\s*<[\s\S]{0,800}\{fmtElapsed\(r\.minutes\)\}/);
    expect(board).not.toContain("waitLabel");
    // The page breadcrumb is gone from the intake (the header carries the one breadcrumb).
    expect(read(PAGE)).not.toContain("breadcrumb={");
  });
});
