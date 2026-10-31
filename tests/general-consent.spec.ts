import pg from "pg";
import { expect, test, type Page } from "@playwright/test";
import { ALREADY_SENT } from "../src/lib/submission-token";
import { CONSENT_MESSAGES, GENERAL_CONSENT, PRINT_WATERMARK, generalConsentNo } from "../src/lib/consents";
import { RUN, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown, panel } from "./support/ui";
import {
  acceptForm,
  consentIdOf,
  createGeneralConsent,
  eventsOn,
  fieldsOf,
  fillAcceptance,
  recordAcceptance,
  send,
  statusOn,
  withField,
} from "./support/consent";

/**
 * General consent, end to end (Phase 2 of the consents plan; owner decisions
 * of 31 Oct 2026). Synthetic patients only, registered by this spec.
 *
 *  1. A nurse creates a pending consent; its printed form carries the draft
 *     wording, its version, blank lines for ink and the attestation, with
 *     "PENDING – not valid until recorded" across it. Opening or refreshing
 *     the print writes nothing; the Print button logs one print (OD-13).
 *  2. A patient under 18 cannot sign for themselves; a witness who is the
 *     signer is refused; Enter in the form records nothing; a guardian's
 *     signature is recorded as accepted, and the form then prints clean.
 *  3. Revocation needs who asked and why; the revoked form prints REVOKED;
 *     Start New Consent replaces it; the record's History tab shows each step.
 *  4. Declining needs a reason; the same form sent twice records once; a form
 *     opened before someone else decided is told so and changes nothing.
 *  5. Two creates sent at the same moment make one consent.
 *  6. Two acceptances of one pending consent sent at the same moment: one is
 *     recorded, the other is told someone else changed it.
 *  7. Re-consent after expiry (on the disposable schema only: the accepted
 *     consent's valid_until is moved into the past): it reads Expired, cannot
 *     be revoked, New General Consent points to it, and Start New Consent
 *     marks it superseded and creates a pending one that names it.
 *
 * WRITES DATA: two patients and their consents. Run on a disposable copy.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(4 * 60_000);

let minor: Registered;
let adult: Registered;
let first = "";

const ADDRESS = "No. 4, Gandhi Road, Velachery, Chennai 600042";
/** Test 6's accepted consent; test 7 lets it expire. */
let accepted = "";

/* Test 7 writes one fixture straight into the disposable schema, under the same guard as procedure-consent.spec.ts. */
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
/** Only a disposable mig_* schema (never mig_test, never public), named again in PROCEDURE_CONSENT_DB_SCHEMA, on the dev database, with a local server. */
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
async function withClient<R>(work: (c: pg.Client) => Promise<R>): Promise<R> {
  if (!DB) throw new Error("refusing: not this spec's disposable schema");
  const c = new pg.Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15_000 });
  await c.connect();
  try {
    return await work(c);
  } finally {
    await c.end().catch(() => {});
  }
}

/** The consent's page, shown. */
async function open(page: Page, consentId: string): Promise<void> {
  await page.goto(`/consents/general/${consentId}`);
  await pageShown(page);
}

test("set-up: two synthetic patients, one aged 12", async ({ page }) => {
  await signInAs(page, "front_desk");
  minor = await registerPatient(page, { name: `Kavya Ravichandran ${RUN.slice(-4)}`, age: "12", sex: "Female", phone: `81${RUN}`, address: ADDRESS });
  adult = await registerPatient(page, { name: `Senthil Murugesan ${RUN.slice(-4)}`, age: "46", sex: "Male", phone: `82${RUN}`, address: ADDRESS });
});

test("1: a nurse creates a pending consent; it prints for signing with PENDING across it; only the Print button logs a print", async ({ page, context }) => {
  await signInAs(page, "nurse");
  await page.goto(`/patients/${minor.id}?tab=consents`);
  await pageShown(page);
  await expect(page.getByRole("navigation", { name: "Patient record" }).locator('[aria-current="page"]')).toHaveText(/^Consents & History/);
  await expect(page.getByText("No general consent on record")).toBeVisible();

  first = await createGeneralConsent(page, minor.id);
  await expect(page.getByText(CONSENT_MESSAGES.created)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: `General Consent ${generalConsentNo(Number(first))}` })).toBeVisible();
  await expect(statusOn(page)).toHaveText("Pending");
  await expect(page.locator("[data-draft-wording]").first()).toContainText("DRAFT – awaiting approval");
  await expect(page.locator("[data-consent-wording]")).toContainText(GENERAL_CONSENT.version);

  // The printed form, for signing.
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await page.goto(`/print/consent-general/${first}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]")).toHaveAttribute("data-print-watermark", PRINT_WATERMARK.pending!);
  await expect(page.locator("[data-print-wording]")).toContainText("DRAFT – awaiting approval");
  await expect(page.getByText(GENERAL_CONSENT.version).first()).toBeVisible();
  for (const caption of ["Signature of patient or guardian", "Signature of witness", "Name of witness", "Staff signature", "Date and time of signing"]) {
    await expect(page.locator(`[data-signature-line="${caption}"]`), caption).toHaveCount(1);
  }
  await expect(page.getByText(/signed in my presence by the person named above/)).toBeVisible();
  await page.reload();
  await pageShown(page);

  // Opening and refreshing it logged nothing.
  const other = await context.newPage();
  expect(await eventsOn(other, first)).toEqual(["created"]);

  // The Print button logs one print.
  await page.getByRole("button", { name: "Print" }).click();
  await expect.poll(() => eventsOn(other, first), { timeout: 20_000 }).toEqual(["created", "printed"]);
  await other.close();
});

test("2: under 18 a guardian signs; the witness is not the signer; Enter records nothing; accepted, the form prints clean", async ({ page }) => {
  await signInAs(page, "front_desk");
  await open(page, first);

  // The patient, aged 12, signing for herself.
  await recordAcceptance(page, { signer: "patient", name: minor.name, witness: "Lakshmi Narayanan" });
  await expect(page.getByText("Not recorded. The patient's recorded age is 12. Under 18, a guardian signs.")).toBeVisible();
  await expect(statusOn(page)).toHaveText("Pending");

  // The witness is the guardian who signed.
  await recordAcceptance(page, { signer: "guardian", name: "Ravichandran Kumar", relationship: "Father", reason: "minor", witness: "ravichandran  KUMAR" });
  await expect(page.getByText("Not recorded. The witness must be someone other than the person who signed.")).toBeVisible();
  await expect(statusOn(page)).toHaveText("Pending");

  // Enter in a one-line field sends nothing (NoImplicitSubmit).
  const form = await fillAcceptance(page, { signer: "guardian", name: "Ravichandran Kumar", relationship: "Father", reason: "minor", witness: "Lakshmi Narayanan" });
  await form.locator('input[name="witnessName"]').press("Enter");
  await form.locator('input[name="signedAt"]').press("Enter");
  await page.waitForTimeout(1_500);
  await open(page, first);
  await expect(statusOn(page)).toHaveText("Pending");

  await recordAcceptance(page, {
    signer: "guardian",
    name: "Ravichandran Kumar",
    relationship: "Father",
    reason: "minor",
    witness: "Lakshmi Narayanan",
    paperRef: `MRD/GC/${RUN}`,
  });
  await expect(page.getByText(CONSENT_MESSAGES.accepted)).toBeVisible();
  await expect(statusOn(page)).toHaveText("Accepted");
  const facts = page.locator("[data-consent-facts]");
  await expect(facts).toContainText("Ravichandran Kumar (Guardian)");
  await expect(facts).toContainText("Father");
  await expect(facts).toContainText("Minor (under 18)");
  await expect(facts).toContainText("Lakshmi Narayanan");
  await expect(facts).toContainText(`MRD/GC/${RUN}`);
  await expect(acceptForm(page), "no decision form once decided").toHaveCount(0);

  await page.goto(`/patients/${minor.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator(`[data-current-consent="${first}"] [data-general-consent-status]`)).toHaveText("Accepted");

  await page.goto(`/print/consent-general/${first}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]"), "an accepted consent prints clean").toHaveCount(0);
  await expect(page.locator('[data-signature-line="Name of the person signing"]')).toContainText("Ravichandran Kumar (Guardian)");
  await expect(page.locator('[data-signature-line="Name of witness"]')).toContainText("Lakshmi Narayanan");
});

test("3: revoking needs who asked and why; the revoked form prints REVOKED; Start New Consent replaces it; the History tab shows each step", async ({ page }) => {
  await signInAs(page, "doctor");
  await open(page, first);
  const revoke = page.locator("form[data-revoke-form]");
  await revoke.locator('input[name="revocationSignerName"]').fill("Ravichandran Kumar");
  await revoke.locator('textarea[name="revokeReason"]').fill("Family wishes to move care to another hospital");
  await revoke.getByRole("button", { name: "Revoke Consent" }).click();
  await expect(page.getByText(CONSENT_MESSAGES.revoked)).toBeVisible();
  await expect(statusOn(page)).toHaveText("Revoked");
  await expect(page.locator("[data-consent-facts]")).toContainText("Family wishes to move care to another hospital");

  await page.goto(`/print/consent-general/${first}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]")).toHaveAttribute("data-print-watermark", PRINT_WATERMARK.revoked!);

  await open(page, first);
  await page.getByRole("button", { name: "Start New Consent" }).click();
  await page.waitForURL((u) => /\/consents\/general\/\d+$/.test(u.pathname) && !u.pathname.endsWith(`/${first}`));
  await pageShown(page);
  const second = consentIdOf(page.url());
  await expect(page.getByText(CONSENT_MESSAGES.reconsented)).toBeVisible();
  await expect(statusOn(page)).toHaveText("Pending");
  await expect(page.locator("[data-consent-facts]")).toContainText(`Replaces${generalConsentNo(Number(first))}`);

  await page.goto(`/patients/${minor.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-consent-row]")).toHaveCount(2);
  await expect(page.locator(`[data-current-consent="${second}"]`)).toBeVisible();

  await page.goto(`/patients/${minor.id}?tab=history`);
  await pageShown(page);
  const history = panel(page, "History");
  const no = generalConsentNo(Number(first));
  await expect(history).toContainText(`General consent ${no} created, pending signature`);
  await expect(history).toContainText(`General consent ${no} accepted: signed by Guardian Ravichandran Kumar`);
  await expect(history).toContainText(`General consent ${no} revoked at the request of Ravichandran Kumar`);
  await expect(history).toContainText(`in place of ${no} (Revoked)`);
});

test("4: declining needs a reason; the same form sent twice records once; a form opened before someone else decided changes nothing", async ({ page }) => {
  await signInAs(page, "front_desk");
  const id = await createGeneralConsent(page, adult.id);
  const path = `/consents/general/${id}`;
  // Loaded from the server, as a browser without script gets it (the forms then carry their action's id).
  await open(page, id);

  // Both forms as they stand on one screen, each with its own token.
  const accepting = await fieldsOf(await fillAcceptance(page, { signer: "patient", name: adult.name, witness: "Lakshmi Narayanan" }));
  const declineForm = page.locator('form[data-decision-form="decline"]');
  await declineForm.locator('textarea[name="declineReason"]').fill("Wishes to discuss with family first");
  const declining = await fieldsOf(declineForm);
  const tokenOf = (f: [string, string][]) => f.find(([k]) => k === "submissionToken")?.[1];
  expect(tokenOf(accepting), "each form on the screen carries its own token").not.toBe(tokenOf(declining));

  // No reason: refused before anything is claimed.
  const blank = await send(page, path, withField(declining, "declineReason", ""));
  expect(blank.flash).toBe("Not recorded. Give the reason the consent was declined.");

  // The same decline, twice: recorded once.
  const a = await send(page, path, declining);
  const b = await send(page, path, declining);
  expect([a.status, b.status]).toEqual([303, 303]);
  expect(a.flash).toBe(CONSENT_MESSAGES.declined);
  expect(b.flash).toBe(ALREADY_SENT);

  // The acceptance opened before the refusal was recorded.
  const stale = await send(page, path, accepting);
  expect(stale.flash).toBe(CONSENT_MESSAGES.stale);

  expect(await eventsOn(page, id)).toEqual(["created", "declined"]);
  await expect(statusOn(page)).toHaveText("Declined");
  await expect(page.locator("[data-consent-facts]")).toContainText("Wishes to discuss with family first");
});

test("5: two creates sent at the same moment make one consent, and it replaces the declined one", async ({ page, context }) => {
  await signInAs(page, "front_desk");
  const two = await context.newPage();
  const path = `/patients/${adult.id}/consents/general/new`;
  for (const p of [page, two]) {
    await p.goto(path);
    await pageShown(p);
  }
  const [x, y] = await Promise.all([
    fieldsOf(page.locator("form").filter({ has: page.getByRole("button", { name: "Create Pending Consent" }) })),
    fieldsOf(two.locator("form").filter({ has: two.getByRole("button", { name: "Create Pending Consent" }) })),
  ]);
  const answers = await Promise.all([send(page, path, x), send(two, path, y)]);
  const made = answers.filter((s) => s.flash === CONSENT_MESSAGES.created);
  expect(made, JSON.stringify(answers)).toHaveLength(1);
  expect(answers.filter((s) => s.flash === CONSENT_MESSAGES.alreadyOnFile), JSON.stringify(answers)).toHaveLength(1);
  await two.close();

  await page.goto(`/patients/${adult.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-consent-row]")).toHaveCount(2);
  const current = await page.locator("[data-current-consent]").getAttribute("data-current-consent");
  await open(page, current!);
  await expect(statusOn(page)).toHaveText("Pending");
  await expect(page.locator("[data-consent-facts]")).toContainText("Replaces");

  // A third create is pointed to the consent on file.
  await page.goto(path);
  await pageShown(page);
  await expect(page.locator("[data-consent-on-file]")).toHaveAttribute("data-consent-on-file", current!);
  await expect(page.getByRole("button", { name: "Create Pending Consent" })).toHaveCount(0);
});

test("6: two acceptances of one pending consent sent at the same moment: one is recorded, the other is told it changed", async ({ page, context }) => {
  await signInAs(page, "front_desk");
  await page.goto(`/patients/${adult.id}?tab=consents`);
  await pageShown(page);
  const id = (await page.locator("[data-current-consent]").getAttribute("data-current-consent"))!;
  const two = await context.newPage();
  const forms: [string, string][][] = [];
  for (const p of [page, two]) {
    await open(p, id);
    forms.push(await fieldsOf(await fillAcceptance(p, { signer: "patient", name: adult.name, witness: "Lakshmi Narayanan" })));
  }
  const tokenOf = (f: [string, string][]) => f.find(([k]) => k === "submissionToken")?.[1];
  expect(tokenOf(forms[0]), "each tab's form carries its own token").not.toBe(tokenOf(forms[1]));
  const path = `/consents/general/${id}`;
  const answers = await Promise.all([send(page, path, forms[0]), send(two, path, forms[1])]);
  await two.close();
  expect(answers.filter((a) => a.flash === CONSENT_MESSAGES.accepted), JSON.stringify(answers)).toHaveLength(1);
  expect(answers.filter((a) => a.flash === CONSENT_MESSAGES.stale), JSON.stringify(answers)).toHaveLength(1);
  expect(await eventsOn(page, id), "one decision, one status change").toEqual(["created", "accepted"]);
  await expect(statusOn(page)).toHaveText("Accepted");
  accepted = id;
});

test("7: re-consent after expiry: Expired, not revocable; Start New Consent supersedes it and the new pending one names it", async ({ page }) => {
  test.skip(!DB, NO_DB);
  expect(accepted, "test 6 left an accepted consent").not.toBe("");
  // A fixture write in the disposable schema only: the accepted consent's 12 months have run out.
  await withClient((c) => c.query(`update ${T("general_consent")} set valid_until = now() - interval '1 day' where id = $1 and status = 'accepted'`, [Number(accepted)]));
  await signInAs(page, "nurse");
  await open(page, accepted);
  await expect(statusOn(page)).toHaveText("Expired");
  await expect(page.locator("form[data-revoke-form]"), "an expired consent is not revoked").toHaveCount(0);

  // New General Consent points to the expired one; the slot is still held by it.
  await page.goto(`/patients/${adult.id}/consents/general/new`);
  await pageShown(page);
  await expect(page.locator("[data-consent-on-file]")).toHaveAttribute("data-consent-on-file", accepted);
  await expect(page.getByText(`The general consent on file, ${generalConsentNo(Number(accepted))}, has expired`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Create Pending Consent" })).toHaveCount(0);

  // Start New Consent: the expired one is superseded (no unique violation), the new pending one names it.
  await open(page, accepted);
  await page.getByRole("button", { name: "Start New Consent" }).click();
  await page.waitForURL((u) => /\/consents\/general\/\d+$/.test(u.pathname) && !u.pathname.endsWith(`/${accepted}`));
  await pageShown(page);
  const fresh = consentIdOf(page.url());
  await expect(page.getByText(CONSENT_MESSAGES.reconsented)).toBeVisible();
  await expect(statusOn(page)).toHaveText("Pending");
  await expect(page.locator("[data-consent-facts]")).toContainText(`Replaces${generalConsentNo(Number(accepted))}`);
  expect(await eventsOn(page, accepted)).toEqual(["created", "accepted", "superseded"]);
  await expect(statusOn(page)).toHaveText("Superseded");
  const rows = await withClient(async (c) =>
    (await c.query(`select id, status, supersedes_id from ${T("general_consent")} where id = any($1::int[]) order by id`, [[Number(accepted), Number(fresh)]])).rows
  );
  expect(rows.map((r) => [r.id, r.status])).toEqual([
    [Number(accepted), "superseded"],
    [Number(fresh), "pending"],
  ]);
  expect(rows[1].supersedes_id).toBe(Number(accepted));
});
