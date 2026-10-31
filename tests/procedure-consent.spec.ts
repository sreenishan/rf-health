import pg from "pg";
import { expect, test, type Page } from "@playwright/test";
import { ALREADY_SENT } from "../src/lib/submission-token";
import { PROCEDURE_CONSENT_ACK, PROCEDURE_MESSAGES, PRINT_WATERMARK, procedureConsentNo } from "../src/lib/consents";
import { RUN, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown, panel } from "./support/ui";
import {
  EXPLANATION,
  acceptForm,
  fieldsOf,
  fillProcedureAcceptance,
  fillProcedureConsent,
  planSurgery,
  procedureEventsOn,
  procedureStatusOn,
  send,
  signAsDoctor,
  withField,
  writeProcedureConsent,
} from "./support/consent";

/**
 * Procedure consent, end to end (Phase 3 of the consents plan; owner decisions
 * OD-7, OD-10, OD-11 and the B5 role matrix, 31 Oct 2026). Synthetic patients
 * only, registered by this spec.
 *
 *  1. The surgery's Consent panel says none is on record (for information: it
 *     blocks nothing); a doctor writes one from it, and the four parts of the
 *     explanation are each required.
 *  2. A nurse is told the doctor has not signed yet; the doctor signs; the
 *     nurse records the patient's signature and the witness (the explanation
 *     confirmed); the same form sent twice records once; the form prints
 *     clean with the explanation and the doctor's signature block.
 *  3. A general consent can never be chosen or posted as a procedure consent:
 *     a post with no surgery creates nothing; another patient's surgery is
 *     refused; the database itself refuses a procedure consent with no
 *     surgery, a blank risk, another patient's surgery, and an event that
 *     names a procedure consent as a general one (on the disposable schema).
 *  4. A cancelled surgery is refused, even for a form opened before it was
 *     cancelled.
 *  5. The surgery's procedure renamed (on the disposable schema; no screen
 *     renames one): "Procedure changed since consent – new consent needed" on
 *     the surgery, the consent and its print; nothing more can be recorded on
 *     it; Write New Consent replaces it (superseded).
 *  6. Revoked before the surgery: prints REVOKED; a new consent replaces it,
 *     is signed and accepted; the surgery is completed; the consent then
 *     shows "Accepted – used", never Expired, and no new consent can be
 *     written for the completed surgery.
 *
 * WRITES DATA: two patients, four surgeries and their consents. Run on a
 * disposable copy. Tests 3 (its database half) and 5 also need the
 * disposable schema's database (see DB below) and are skipped without it.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

/* ── The disposable schema's database (opt-in, as tests/try-again.spec.ts) ── */

const SCHEMA = process.env.MIG_SCHEMA ?? "";
/** rf-health-dev's project ref ends so (the same guard as tests/disposable/migration-0017.ts). */
const DEV_REF_SUFFIX = "bczt";
const DB_URL = process.env.DATABASE_URL ?? "";
const DB_REF = (() => {
  try {
    return new URL(DB_URL).username.split(".")[1] ?? "";
  } catch {
    return "";
  }
})();
/**
 * Only a disposable mig_* schema (never mig_test, never public), named a
 * second time in PROCEDURE_CONSENT_DB_SCHEMA as this spec's own opt-in, on the
 * dev database, with a local server under test.
 */
const DB =
  /^mig_[a-z0-9_]+$/.test(SCHEMA) &&
  SCHEMA !== "mig_test" &&
  process.env.PROCEDURE_CONSENT_DB_SCHEMA === SCHEMA &&
  DB_REF.endsWith(DEV_REF_SUFFIX) &&
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/.test(process.env.HMS_URL ?? "");
const NO_DB =
  "needs the disposable schema's database: MIG_SCHEMA and PROCEDURE_CONSENT_DB_SCHEMA naming the same mig_* schema, DATABASE_URL (node --env-file) and HMS_URL on localhost";
const T = (table: string) => `"${SCHEMA}"."${table}"`;

/** One connection to the dev database, closed afterwards. Every statement names the disposable schema. */
async function withClient<T>(work: (c: pg.Client) => Promise<T>): Promise<T> {
  if (!DB) throw new Error("refusing: not this spec's disposable schema");
  const c = new pg.Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15_000 });
  await c.connect();
  try {
    return await work(c);
  } finally {
    await c.end().catch(() => {});
  }
}

/* ── The run ─────────────────────────────────────────────────────────────── */

let p: Registered;
let q: Registered;
let s1 = "";
let s2 = "";
let s3 = "";
let c1 = "";
/** Test 6's accepted consent, used once its surgery is completed (test 7 renames that surgery). */
let used = "";
let c2 = "";

const ADDRESS = "No. 21, Nehru Street, Tambaram, Chennai 600045";
const S1 = `Diagnostic laparoscopy ${RUN.slice(-4)}`;
const S2 = `Hysteroscopic polypectomy ${RUN.slice(-4)}`;
const S3 = `Cervical cerclage ${RUN.slice(-4)}`;

async function open(page: Page, consentId: string): Promise<void> {
  await page.goto(`/consents/procedure/${consentId}`);
  await pageShown(page);
}

/** The surgery's Consent panel. */
function consentPanel(page: Page) {
  return page.locator("[data-surgery-consent]");
}

const pad = (n: number) => String(n).padStart(2, "0");
/** A datetime-local value `days` from today, at a random night time. */
function nightSlot(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(1 + Math.floor(Math.random() * 4))}:${pad(Math.floor(Math.random() * 12) * 5)}`;
}

test("set-up: two synthetic patients, and a doctor plans three surgeries", async ({ page }) => {
  await signInAs(page, "front_desk");
  p = await registerPatient(page, { name: `Revathi Sundaram ${RUN.slice(-4)}`, age: "36", sex: "Female", phone: `85${RUN}`, address: ADDRESS });
  q = await registerPatient(page, { name: `Malathi Gopal ${RUN.slice(-4)}`, age: "41", sex: "Female", phone: `86${RUN}`, address: ADDRESS });
  await signInAs(page, "doctor");
  s1 = await planSurgery(page, p.id, S1);
  s2 = await planSurgery(page, q.id, S2);
  s3 = await planSurgery(page, p.id, S3);
});

test("1: the surgery shows no consent, for information; a doctor writes one from it; each part of the explanation is required", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/surgeries/${s1}`);
  await pageShown(page);
  await expect(consentPanel(page)).toHaveAttribute("data-surgery-consent", "none");
  await expect(consentPanel(page)).toContainText("No procedure consent on record for this surgery.");
  await expect(consentPanel(page).locator("[data-consent-informational]")).toHaveText("For information: this does not stop the surgery being scheduled or completed.");
  // OD-10: the case's own moves are offered as before.
  await expect(page.getByRole("button", { name: "Send for Review" })).toBeVisible();
  await consentPanel(page).getByRole("link", { name: "Write Procedure Consent" }).click();
  await page.waitForURL(new RegExp(`/patients/${p.id}/consents/procedure/new\\?surgery=${s1}$`));
  await pageShown(page);
  await expect(page.locator("[data-consent-surgery]")).toContainText(S1);
  await expect(page.locator("[data-draft-wording]").first()).toContainText("DRAFT – awaiting approval");
  await expect(page.locator("[data-consent-wording]")).toContainText(PROCEDURE_CONSENT_ACK.version);

  // Each of the four parts, blank: refused before anything is written.
  const form = await fillProcedureConsent(page, p.id, s1);
  const fields = await fieldsOf(form);
  const path = `/patients/${p.id}/consents/procedure/new?surgery=${s1}`;
  for (const [k, label] of [
    ["purpose", "purpose"],
    ["benefits", "expected benefits"],
    ["risks", "risks"],
    ["alternatives", "alternatives"],
  ]) {
    expect((await send(page, path, withField(fields, k, "  "))).flash, k).toBe(`Not created. Write the ${label} for the patient.`);
  }

  await form.getByRole("button", { name: "Create Procedure Consent" }).click();
  await page.waitForURL(/\/consents\/procedure\/\d+$/);
  await pageShown(page);
  c1 = /\/consents\/procedure\/(\d+)$/.exec(page.url())![1];
  await expect(page.getByText(PROCEDURE_MESSAGES.created)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: `Procedure Consent ${procedureConsentNo(Number(c1))}` })).toBeVisible();
  await expect(procedureStatusOn(page)).toHaveText("Pending");
  await expect(page.locator("[data-consent-facts]")).toContainText(S1);
  await expect(page.locator("[data-consent-facts]")).toContainText("Not signed yet");
  const explanation = page.locator("[data-procedure-explanation]");
  for (const v of Object.values(EXPLANATION)) await expect(explanation).toContainText(v);

  // The same create sent again (the form as it stood): one consent, not two.
  expect((await send(page, path, fields)).flash).toBe(ALREADY_SENT);
  await page.goto(`/surgeries/${s1}`);
  await pageShown(page);
  await expect(consentPanel(page)).toHaveAttribute("data-surgery-consent", c1);
  await expect(consentPanel(page).locator("[data-procedure-consent-status]")).toHaveText("Pending");
  await expect(consentPanel(page).getByRole("link", { name: /^Write/ }), "a pending consent stands").toHaveCount(0);
});

test("2: the nurse waits for the doctor's signature; the doctor signs; the nurse records the patient and the witness; it prints clean", async ({ page, context }) => {
  await signInAs(page, "nurse");
  await open(page, c1);
  await expect(page.locator("[data-awaiting-doctor]")).toBeVisible();
  await expect(acceptForm(page), "no acceptance before the doctor signs").toHaveCount(0);
  await expect(page.locator("form[data-sign-form]"), "a nurse does not sign as the doctor").toHaveCount(0);

  const doctor = await context.browser()!.newContext();
  const dp = await doctor.newPage();
  await signInAs(dp, "doctor");
  await open(dp, c1);
  await signAsDoctor(dp);
  await expect(dp.getByText(PROCEDURE_MESSAGES.signed)).toBeVisible();
  await expect(dp.locator("form[data-sign-form]"), "signed once").toHaveCount(0);
  await doctor.close();

  await open(page, c1);
  const sign = { signer: "patient" as const, name: p.name, witness: "Shanthi Krishnan", paperRef: `MRD/PC/${RUN}`, interpreter: "Anbu Selvan" };
  // The explanation not confirmed: refused.
  const unconfirmed = await fieldsOf(await fillProcedureAcceptance(page, { ...sign, explained: false }));
  expect((await send(page, `/consents/procedure/${c1}`, unconfirmed)).flash).toBe(
    "Not recorded. Confirm that the doctor explained the procedure, its risks and the alternatives, and that the questions were answered."
  );
  // Recorded; the same form sent again records once.
  await open(page, c1);
  const fields = await fieldsOf(await fillProcedureAcceptance(page, sign));
  const a = await send(page, `/consents/procedure/${c1}`, fields);
  const b = await send(page, `/consents/procedure/${c1}`, fields);
  expect(a.flash).toBe(PROCEDURE_MESSAGES.accepted);
  expect(b.flash).toBe(ALREADY_SENT);
  expect(await procedureEventsOn(page, c1)).toEqual(["created", "signed", "accepted"]);
  await expect(procedureStatusOn(page)).toHaveText("Accepted");
  const facts = page.locator("[data-consent-facts]");
  await expect(facts).toContainText(`${p.name} (Patient)`);
  await expect(facts).toContainText("Shanthi Krishnan");
  await expect(facts).toContainText("Anbu Selvan");

  await page.goto(`/surgeries/${s1}`);
  await pageShown(page);
  await expect(consentPanel(page).locator("[data-procedure-consent-status]")).toHaveText("Accepted");
  await expect(consentPanel(page).locator("[data-consent-informational]"), "covered").toHaveCount(0);

  await page.addInitScript(() => {
    window.print = () => {};
  });
  await page.goto(`/print/consent-procedure/${c1}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]"), "an accepted consent prints clean").toHaveCount(0);
  await expect(page.locator("[data-print-procedure]")).toContainText(S1);
  for (const v of [EXPLANATION.purpose, EXPLANATION.risks, EXPLANATION.alternatives]) await expect(page.locator("[data-print-explanation]")).toContainText(v);
  await expect(page.locator("[data-print-wording]")).toContainText("DRAFT – awaiting approval");
  await expect(page.locator('[data-signature-line="Name of witness"]')).toContainText("Shanthi Krishnan");
  await expect(page.locator('[data-signature="consultant"]')).toContainText("Doctor who explained the procedure");
  // Opening it logged nothing; the Print button logs one print (OD-13).
  const other = await context.newPage();
  expect(await procedureEventsOn(other, c1)).toEqual(["created", "signed", "accepted"]);
  await page.getByRole("button", { name: "Print" }).click();
  await expect.poll(() => procedureEventsOn(other, c1), { timeout: 20_000 }).toEqual(["created", "signed", "accepted", "printed"]);
  await other.close();

  await page.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(page);
  await expect(panel(page, "Procedure Consents").locator(`[data-procedure-consent-row="${c1}"] [data-procedure-consent-status]`)).toHaveText("Accepted");
});

test("3: a general consent can never be chosen or posted as a procedure consent; another patient's surgery is refused", async ({ page }) => {
  await signInAs(page, "doctor");
  // Choosing: New Procedure Consent lists surgeries only.
  await page.goto(`/patients/${p.id}/consents/procedure/new`);
  await pageShown(page);
  const choices = page.locator("[data-consent-surgeries] li");
  await expect(choices).toHaveCount(2);
  await expect(page.locator("[data-consent-surgeries]")).not.toContainText(/general consent/i);

  // Posting: the form for S3 sent with no surgery, with Q's surgery, and for Q with P's surgery.
  const fields = await fieldsOf(await fillProcedureConsent(page, p.id, s3));
  const path = `/patients/${p.id}/consents/procedure/new?surgery=${s3}`;
  expect((await send(page, path, withField(fields, "surgeryId", ""))).flash).toBe(PROCEDURE_MESSAGES.surgeryNotFound);
  expect((await send(page, path, withField(fields, "surgeryId", s2))).flash).toBe(PROCEDURE_MESSAGES.surgeryNotFound);
  expect((await send(page, path, withField(fields, "patientId", q.id))).flash).toBe(PROCEDURE_MESSAGES.surgeryNotFound);
  // Another patient's surgery under this patient's address is not found.
  const res = await page.request.get(`/patients/${p.id}/consents/procedure/new?surgery=${s2}`, { failOnStatusCode: false });
  const body = await res.text();
  expect(res.status() === 404 || body.includes("NEXT_HTTP_ERROR_FALLBACK;404"), String(res.status())).toBe(true);

  await page.goto(`/patients/${q.id}?tab=consents`);
  await pageShown(page);
  await expect(page.getByText("No procedure consent on record")).toBeVisible();
  await page.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-procedure-consent-row]"), "only the one written in test 1").toHaveCount(1);
});

test("3b: the database refuses a procedure consent with no surgery, a blank risk or another patient's surgery, and a general event naming it", async () => {
  test.skip(!DB, NO_DB);
  const codes = await withClient(async (c) => {
    await c.query("begin");
    try {
      const doctor = (await c.query<{ id: number }>(`select id from ${T("app_user")} where role = 'doctor' order by id limit 1`)).rows[0].id;
      const attempt = async (sql: string, params: unknown[]) => {
        await c.query("savepoint probe");
        try {
          await c.query(sql, params);
          await c.query("release savepoint probe");
          return "ok";
        } catch (e) {
          await c.query("rollback to savepoint probe");
          return (e as { code?: string }).code ?? "error";
        }
      };
      const cols = `patient_id, created_by, surgery_id, procedure_name, purpose, benefits, risks, alternatives, consent_version, consent_text, doctor_user_id`;
      const row = (patient: string, surgery: string | null, risks = "Bleeding") => [
        Number(patient),
        doctor,
        surgery === null ? null : Number(surgery),
        "A procedure",
        "Purpose",
        "Benefits",
        risks,
        "Alternatives",
        PROCEDURE_CONSENT_ACK.version,
        PROCEDURE_CONSENT_ACK.text,
        doctor,
      ];
      const insert = `insert into ${T("procedure_consent")} (${cols}) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`;
      const out = {
        noSurgery: await attempt(insert, row(p.id, null)),
        blankRisk: await attempt(insert, row(p.id, s3, "   ")),
        otherPatientsSurgery: await attempt(insert, row(q.id, s3)),
        generalEventNamingProcedure: await attempt(
          `insert into ${T("consent_event")} (consent_kind, procedure_consent_id, event, to_status, by_user) values ('general', $1, 'created', 'pending', $2)`,
          [Number(c1), doctor]
        ),
        valid: await attempt(insert, row(p.id, s3)),
        generalHasSurgery: (
          await c.query<{ n: number }>(
            "select count(*)::int n from information_schema.columns where table_schema = $1 and table_name = 'general_consent' and column_name = 'surgery_id'",
            [SCHEMA]
          )
        ).rows[0].n,
      };
      return out;
    } finally {
      // Nothing of the probe is kept.
      await c.query("rollback");
    }
  });
  expect(codes).toEqual({
    noSurgery: "23502",
    blankRisk: "23514",
    otherPatientsSurgery: "23503",
    generalEventNamingProcedure: "23514",
    valid: "ok",
    generalHasSurgery: 0,
  });
});

test("4: a cancelled surgery is refused, even for a form opened before it was cancelled", async ({ page }) => {
  await signInAs(page, "doctor");
  const fields = await fieldsOf(await fillProcedureConsent(page, p.id, s3));
  await page.goto(`/surgeries/${s3}`);
  await pageShown(page);
  await page.getByLabel("Reason for cancelling").fill("Patient chose to wait for the next pregnancy scan");
  await page.getByRole("button", { name: "Cancel Surgery" }).click();
  await expect(page.getByText(/^Surgery cancelled\./).first()).toBeVisible();
  await expect(consentPanel(page).getByRole("link", { name: /^Write/ }), "nothing to write for a cancelled surgery").toHaveCount(0);

  const path = `/patients/${p.id}/consents/procedure/new?surgery=${s3}`;
  expect((await send(page, path, fields)).flash).toBe(PROCEDURE_MESSAGES.surgeryCancelled);
  await page.goto(path);
  await pageShown(page);
  await expect(page.locator("[data-consent-refused]")).toContainText(PROCEDURE_MESSAGES.surgeryCancelled);
  await expect(page.locator("form[data-procedure-consent-form]")).toHaveCount(0);
});

test("5: the surgery's procedure renamed: new consent needed on the surgery, the consent and its print; Write New Consent replaces it", async ({ page }) => {
  test.skip(!DB, NO_DB);
  await signInAs(page, "doctor");
  c2 = await writeProcedureConsent(page, q.id, s2);
  const renamed = `Operative hysteroscopy ${RUN.slice(-4)}`;
  await withClient((c) => c.query(`update ${T("surgery")} set procedure_name = $1 where id = $2`, [renamed, Number(s2)]));

  await page.goto(`/surgeries/${s2}`);
  await pageShown(page);
  await expect(consentPanel(page).locator("[data-procedure-changed]")).toContainText("Procedure changed since consent – new consent needed");
  await open(page, c2);
  await expect(page.locator("[data-procedure-changed-notice]")).toContainText(`Written for ${S2}; the surgery is now ${renamed}.`);
  await expect(page.locator("form[data-sign-form]"), "nothing more is recorded on it").toHaveCount(0);
  await expect(page.locator("form[data-decision-form]")).toHaveCount(0);
  await page.goto(`/print/consent-procedure/${c2}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]")).toHaveAttribute("data-print-watermark", "PROCEDURE CHANGED – new consent needed");

  await open(page, c2);
  await page.getByRole("link", { name: "Write New Consent" }).click();
  await page.waitForURL(new RegExp(`/patients/${q.id}/consents/procedure/new\\?surgery=${s2}$`));
  const form = await fillProcedureConsent(page, q.id, s2);
  await form.getByRole("button", { name: "Create Procedure Consent" }).click();
  await page.waitForURL((u) => /\/consents\/procedure\/\d+$/.test(u.pathname) && !u.pathname.endsWith(`/${c2}`));
  await pageShown(page);
  await expect(page.locator("[data-consent-facts]")).toContainText(renamed);
  await expect(page.locator("[data-consent-facts]")).toContainText(`Replaces${procedureConsentNo(Number(c2))}`);
  expect(await procedureEventsOn(page, c2)).toEqual(["created", "superseded"]);
  await expect(procedureStatusOn(page)).toHaveText("Superseded");
});

test("6: revoked before the surgery, then replaced, signed and accepted; once the surgery is completed the consent is used, never expired", async ({ page }) => {
  await signInAs(page, "doctor");
  await open(page, c1);
  const revoke = page.locator("form[data-revoke-form]");
  await revoke.locator('input[name="revocationSignerName"]').fill(p.name);
  await revoke.locator('textarea[name="revokeReason"]').fill("Wants to discuss the procedure with her husband first");
  await revoke.getByRole("button", { name: "Revoke Consent" }).click();
  await expect(page.getByText(PROCEDURE_MESSAGES.revoked)).toBeVisible();
  await expect(procedureStatusOn(page)).toHaveText("Revoked");
  await page.goto(`/print/consent-procedure/${c1}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]")).toHaveAttribute("data-print-watermark", PRINT_WATERMARK.revoked!);

  // A new consent replaces the revoked one; the doctor signs; the doctor records the acceptance.
  await open(page, c1);
  await page.getByRole("link", { name: "Write New Consent" }).click();
  await page.waitForURL(/\/consents\/procedure\/new\?surgery=/);
  const form = await fillProcedureConsent(page, p.id, s1);
  await form.getByRole("button", { name: "Create Procedure Consent" }).click();
  await page.waitForURL((u) => /\/consents\/procedure\/\d+$/.test(u.pathname) && !u.pathname.endsWith(`/${c1}`));
  await pageShown(page);
  const c3 = /\/consents\/procedure\/(\d+)$/.exec(page.url())![1];
  used = c3;
  await signAsDoctor(page);
  await (await fillProcedureAcceptance(page, { signer: "patient", name: p.name, witness: "Shanthi Krishnan" })).getByRole("button", { name: "Record Acceptance" }).click();
  await page.waitForLoadState("load");
  await pageShown(page);
  await expect(page.getByText(PROCEDURE_MESSAGES.accepted)).toBeVisible();
  // The revoked one keeps its history (opening its print page logged no print).
  expect(await procedureEventsOn(page, c1)).toEqual(["created", "signed", "accepted", "printed", "revoked"]);

  // The surgery: review, fit, a slot a few days back, completed (nothing about the consent blocks it).
  await page.goto(`/surgeries/${s1}`);
  await pageShown(page);
  await page.getByRole("button", { name: "Send for Review" }).click();
  await expect(page.getByText(/^Sent for review\./).first()).toBeVisible();
  const decision = panel(page, "Record Decision");
  await decision.getByRole("radio", { name: /^Fit for surgery/ }).check();
  await decision.getByLabel("Decision notes").fill("Fit for day-care laparoscopy under general anaesthesia.");
  await page.getByRole("button", { name: "Record Decision" }).click();
  await expect(page.getByText(/^Recorded: fit for surgery\./).first()).toBeVisible();
  let booked = false;
  for (let i = 0; i < 6 && !booked; i++) {
    await page.getByLabel("Start").fill(nightSlot(-(2 + Math.floor(Math.random() * 4))));
    await page.locator('select[name="theatre"]').selectOption("Minor OT");
    await page.getByLabel("Duration (minutes)").fill("30");
    await page.getByRole("button", { name: "Schedule Surgery" }).click();
    const ok = page.getByText(/^Surgery scheduled in Minor OT/).first();
    await expect(ok.or(page.getByRole("alert").filter({ hasText: /^Not scheduled\./ })).first()).toBeVisible();
    booked = await ok.isVisible();
  }
  expect(booked, "a free slot a few days back").toBe(true);
  await page.getByRole("button", { name: "Mark Completed" }).click();
  await expect(page.getByText("Surgery recorded as completed.", { exact: true }).first()).toBeVisible();

  await expect(consentPanel(page).locator("[data-procedure-consent-status]")).toHaveText("Accepted – used");
  await expect(consentPanel(page).getByRole("link", { name: /^Write/ })).toHaveCount(0);
  await open(page, c3);
  await expect(procedureStatusOn(page)).toHaveText("Accepted – used");
  await expect(page.getByText(/^Used for the surgery on /).first()).toBeVisible();
  await expect(page.locator("form[data-revoke-form]"), "a used consent is not revoked").toHaveCount(0);
  await page.goto(`/print/consent-procedure/${c3}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]"), "a used consent prints clean").toHaveCount(0);
  await page.goto(`/patients/${p.id}/consents/procedure/new?surgery=${s1}`);
  await pageShown(page);
  await expect(page.locator("[data-consent-refused]")).toContainText(PROCEDURE_MESSAGES.surgeryCompleted);
});

test("7: a completed surgery whose procedure was changed after the consent: never a clean 'used', and it prints PROCEDURE CHANGED", async ({ page }) => {
  test.skip(!DB, NO_DB);
  expect(used, "test 6 left a used consent").not.toBe("");
  const renamed = `Laparoscopic appendicectomy ${RUN.slice(-4)}`;
  await withClient((c) => c.query(`update ${T("surgery")} set procedure_name = $1 where id = $2`, [renamed, Number(s1)]));
  try {
    await signInAs(page, "doctor");
    await page.goto(`/surgeries/${s1}`);
    await pageShown(page);
    await expect(consentPanel(page).locator("[data-procedure-consent-status]")).toHaveText("Accepted – procedure changed");
    await expect(consentPanel(page).locator("[data-procedure-changed]")).toContainText(`Written for ${S1}; the surgery is now ${renamed}.`);
    await open(page, used);
    await expect(procedureStatusOn(page)).toHaveText("Accepted – procedure changed");
    await expect(page.locator("[data-procedure-changed-notice]")).toContainText(`Written for ${S1}; the surgery is now ${renamed}.`);
    await expect(page.getByText(/^Used for the surgery on /), "not shown as used for it").toHaveCount(0);
    await page.goto(`/print/consent-procedure/${used}`);
    await pageShown(page);
    await expect(page.locator("[data-print-watermark]")).toHaveAttribute("data-print-watermark", "PROCEDURE CHANGED – not valid for the surgery performed");
    await page.goto(`/patients/${p.id}?tab=consents`);
    await pageShown(page);
    await expect(page.locator('[data-procedure-consent-status="used_changed"]').first()).toBeVisible();
  } finally {
    await withClient((c) => c.query(`update ${T("surgery")} set procedure_name = $1 where id = $2`, [S1, Number(s1)]));
  }
});
