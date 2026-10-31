import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  ALREADY_SENT,
  SUBMISSION_FIELD,
  SUBMISSION_PURGE_BATCH,
  SUBMISSION_TTL_DAYS,
  isSubmissionToken,
  newSubmissionToken,
  readSubmissionToken,
} from "../src/lib/submission-token";
import { STILL_TO_BE_SEEN, openArrivalRefusal, openCasualtyArrival } from "../src/lib/casualty";
import { ENCOUNTER_STATUS, ENCOUNTER_STATUS_ORDER } from "../src/lib/constants";
import { fmtDateTime, fmtTime } from "../src/lib/utils";

/**
 * One-time submission tokens (GAP-057) and one open casualty arrival per
 * patient (GAP-023): the pure rules, without a browser or a database.
 *
 *  - The token every covered form carries: drawn fresh (random, base64url, 24
 *    characters), read back from a post only when it has the shape the
 *    form_submission CHECK accepts, and treated as "no token" otherwise.
 *  - Migration 0016: listed in the journal after 0015, its CHECK the same
 *    shape as the code's, with a hand-run rollback that drops only its table.
 *  - Casualty: an arrival is open while its visit is still to be seen and not
 *    closed; the refusal of a second one names the open one.
 *
 * The browser spec (duplicate-submit.spec.ts) replays the forms themselves.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

/** A post carrying `value` in the token field (or nothing when undefined). */
function post(value?: string | Blob): FormData {
  const fd = new FormData();
  fd.set("encounterId", "12");
  if (value !== undefined) fd.set(SUBMISSION_FIELD, value);
  return fd;
}

test.describe("submission tokens", () => {
  test("a fresh token per render: 144 random bits, base64url, never the same twice", () => {
    const tokens = Array.from({ length: 2000 }, () => newSubmissionToken());
    expect(tokens.filter((t) => !/^[A-Za-z0-9_-]{24}$/.test(t) || !isSubmissionToken(t))).toEqual([]);
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  test("read from the post only when it is a token; anything else is a post without one", () => {
    const t = newSubmissionToken();
    expect(readSubmissionToken(post(t))).toBe(t);
    // No field at all: a page opened before tokens existed.
    expect(readSubmissionToken(post())).toBeNull();
    for (const bad of [
      "",
      "   ",
      "short",
      "A".repeat(15),
      "A".repeat(65),
      "has spaces in it, sixteen+",
      "plus+and/slash=padded====",
      "'; drop table form_submission; --",
    ]) {
      expect(readSubmissionToken(post(bad)), JSON.stringify(bad)).toBeNull();
    }
    // A file in the field is not a token either.
    expect(readSubmissionToken(post(new Blob(["x"])))).toBeNull();
    // The shape's bounds.
    expect(readSubmissionToken(post("A".repeat(16)))).toBe("A".repeat(16));
    expect(readSubmissionToken(post("a-_".repeat(21) + "z"))).toBe("a-_".repeat(21) + "z");
  });

  test("what a second submission is told, and how long a used token is kept", () => {
    expect(SUBMISSION_FIELD).toBe("submissionToken");
    expect(ALREADY_SENT).toBe("Already recorded: this form was sent once already.");
    expect(SUBMISSION_TTL_DAYS).toBe(30);
    expect(SUBMISSION_PURGE_BATCH).toBeGreaterThan(0);
    expect(SUBMISSION_PURGE_BATCH).toBeLessThanOrEqual(100);
  });

  test("migration 0016: after 0015 in the journal, the same token shape as the code, RLS on, no public grants; a rollback that drops only its table", () => {
    const journal = JSON.parse(read("drizzle/meta/_journal.json")) as {
      entries: { idx: number; when: number; tag: string }[];
    };
    const tags = journal.entries.map((e) => e.tag);
    const at = tags.indexOf("0016_form_submission");
    expect(at).toBe(tags.indexOf("0015_result_corrections") + 1);
    const entry = journal.entries[at];
    expect(entry.idx).toBe(16);
    expect(entry.when).toBe(1791938100000);
    expect(entry.when).toBeGreaterThan(journal.entries[at - 1].when);

    const sql = read("drizzle/0016_form_submission.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "form_submission"/);
    expect(sql).toMatch(/"token" text PRIMARY KEY NOT NULL/);
    expect(sql).toMatch(/REFERENCES "public"\."app_user"\("id"\)/);
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS "form_submission_created_at_idx" ON "form_submission" \("created_at"\)/);
    expect(sql).toMatch(/ALTER TABLE "form_submission" ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON TABLE "form_submission" FROM anon, authenticated/);
    expect(sql).not.toMatch(/^\s*GRANT\b/im);
    // The database accepts exactly what the code calls a token.
    const check = /"token" ~ '([^']+)'/.exec(sql)?.[1];
    expect(check).toBe("^[A-Za-z0-9_-]{16,64}$");
    const shape = new RegExp(check!);
    for (const t of [newSubmissionToken(), "A".repeat(16), "A".repeat(64), "A".repeat(15), "A".repeat(65), "a b c d e f g h i j"]) {
      expect(shape.test(t), t).toBe(isSubmissionToken(t));
    }

    const down = read("drizzle/rollback/0016_form_submission.down.sql");
    const statements = down
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    expect(statements).toEqual(['DROP TABLE IF EXISTS "form_submission"']);
  });

  test("the prescription pad carries a token and addPrescription claims it, as the other covered forms (DG-07)", () => {
    const pad = read("src/app/(app)/doctor/_lib/order-pad.tsx");
    const rxForm = pad.slice(pad.indexOf("action={addPrescription}"));
    expect(rxForm.slice(0, rxForm.indexOf("</form>"))).toContain("<SubmissionToken />");

    const clinical = read("src/app/actions/clinical.ts");
    const action = clinical.slice(clinical.indexOf("export async function addPrescription("));
    const body = action.slice(0, action.indexOf("\nexport async function"));
    // A doctor's alone: it names itself, so the administrator is refused it (D-09).
    expect(body).toMatch(/const user = await authorize\(\["doctor"\], "addPrescription"\);/);
    expect(body).toContain('submissionOf(fd, "addPrescription", user.id)');
    expect(body).toContain("sentOnce(to, () => db.transaction(");
    // Claimed after every refusal, just before the line is written.
    expect(body.indexOf("await claimSubmission(tx, sent);")).toBeGreaterThan(body.indexOf('kind: "duplicate"'));
    // (The insert may be chained over lines since Phase 6 returns the new line's id for the allergy override audit.)
    const insert = body.search(/tx\s*\.insert\(prescription\)/);
    expect(insert, "the line is written").toBeGreaterThan(-1);
    expect(body.indexOf("await claimSubmission(tx, sent);")).toBeLessThan(insert);
    // Sent again without "Add it again", the line this form added is "Already recorded", not a duplicate warning.
    expect(body).toMatch(/if \(outcome\.kind === "duplicate"\) \{\s*\/\/[^\n]*\n\s*if \(await alreadySubmitted\(sent\)\) await alreadySent\(to\);/);
  });
});

test.describe("one open casualty arrival per patient", () => {
  test("open while still to be seen and not closed; seen, admitted or closed, a new arrival may open", () => {
    for (const s of STILL_TO_BE_SEEN) expect(openCasualtyArrival(s), s).toBe(true);
    expect([...STILL_TO_BE_SEEN]).toEqual(["waiting", "vitals_done", "in_consultation"]);
    for (const s of ENCOUNTER_STATUS_ORDER.filter((x) => !STILL_TO_BE_SEEN.includes(x))) {
      expect(openCasualtyArrival(s), s).toBe(false);
    }
    expect(openCasualtyArrival("entered_in_error")).toBe(false);
    expect(openCasualtyArrival("left_unseen")).toBe(false);
  });

  test("the refusal names the patient, the open arrival's acuity, time and stage", () => {
    const now = new Date(2026, 9, 14, 10, 30);
    const today = new Date(2026, 9, 14, 10, 12);
    expect(
      openArrivalRefusal({ patientName: "Dinesh Kumar Pandian", level: "red", arrivedAt: today, status: "waiting" }, now)
    ).toBe(
      `Not registered. Dinesh Kumar Pandian already has an open casualty arrival (Red: immediate, arrived ${fmtTime(today)}, ${ENCOUNTER_STATUS.waiting}). It is highlighted on the board; a second arrival is not opened while it is still to be seen.`
    );
    // Carried over from an earlier day: the date is named too.
    const yesterday = new Date(2026, 9, 13, 23, 50);
    expect(
      openArrivalRefusal({ patientName: "Saroja Annamalai", level: "amber", arrivedAt: yesterday, status: "vitals_done" }, now)
    ).toContain(`(Amber: urgent, arrived ${fmtDateTime(yesterday)}, Vitals Done)`);
  });
});
