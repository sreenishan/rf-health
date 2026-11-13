import pg from "pg";
import { expect, test, type Page } from "@playwright/test";
import {
  DASHBOARD_KINDS,
  DASHBOARD_PAGE_SIZE,
  DASHBOARD_STATUSES,
  GENERAL_CONSENT,
  PROCEDURE_CONSENT_ACK,
  REPORT_DELIVERY_CONSENT,
  VALUABLES_ACK,
  dashboardDayValue,
  dashboardHref,
  dashboardKindsShown,
  dashboardStatus,
  effectiveStatus,
  generalConsentNo,
  parseDashboardFilters,
  procedureConsentNo,
  procedureShownStatus,
  reportDeliveryNo,
  valuablesNo,
  DASHBOARD_MESSAGES,
  type ConsentStatus,
  type DashboardStatus,
} from "../src/lib/consents";
import { CONSENTS_DASHBOARD_ROLES, NAV_BY_ROLE, canAccess, consentsDashboardKinds, type Role } from "../src/lib/access";
import { parseId } from "../src/lib/ids";
import { RUN, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * The consents dashboard (Phase 8 of the consents plan, B6; owner decisions of
 * 31 Oct 2026). Synthetic patients only, registered by this spec.
 *
 * Rules (no browser): the dashboard's status is the consent's own
 * (effectiveStatus, procedureShownStatus), expired never counted as accepted;
 * the filters keep ids, enums and days only; who opens it and which kinds each
 * role is shown.
 *
 * In the browser, on rows written straight into the disposable schema (the
 * statuses a screen would take days to reach: an expired consent, a used one,
 * a revoked one from ten days ago):
 *  1. The administrator: the tiles for one patient (pending, accepted, declined,
 *     revoked, expired; a used procedure consent is accepted, never expired),
 *     each tile's count equals the list's total under that status, for the
 *     patient and for every record; the tiles equal the same rule computed
 *     here from the database; read-only row actions.
 *  2. The front desk: no procedure consent, even asked for by address; Revoke
 *     and Re-consent where the desk may, landing on the consent's own form.
 *  3. A nurse: the doctor, type and date filters; a UHID typed in the filter
 *     is sent by POST and becomes the patient's id in the address (no name,
 *     no UHID, even when it names no patient). A doctor: no Consents menu
 *     entry and the dashboard refused (owner, 13 Nov 2026); the record's tab
 *     lists the procedure consents, and Write New Consent on an expired one
 *     opens a new one for its surgery.
 *  4. A nurse and medical records: what each may do per row.
 *  5. The laboratory, radiology, pharmacy, billing and insurance desks are
 *     refused, and have no menu entry.
 *  6. Layout: a table on a tablet and up, with at least 12px spare; stacked
 *     on a phone; nothing scrolls sideways.
 *
 * WRITES DATA: three patients, three surgeries, eight consents, a valuables
 * declaration. Run on a disposable copy; the browser part needs the disposable
 * schema's database (as tests/procedure-consent.spec.ts) and is skipped
 * without it.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

/* ── Rules ───────────────────────────────────────────────────────────────── */

const NOW = new Date(2026, 9, 31, 11, 0);
const HOUR = 3_600_000;
const STORED: ConsentStatus[] = ["pending", "accepted", "declined", "revoked", "superseded"];
const VALID: (Date | null)[] = [null, new Date(NOW.getTime() - HOUR), NOW, new Date(NOW.getTime() + HOUR)];
const SURGERY: (string | null)[] = [null, "tentative", "scheduled", "completed", "cancelled"];

test.describe("rules", () => {
  test("a tile is the consent's own status: expired is accepted past valid_until, never a used or cancelled surgery's consent", () => {
    for (const status of STORED)
      for (const validUntil of VALID)
        for (const s of SURGERY) {
          const row = { status, validUntil };
          const got = dashboardStatus(row, s ? { status: s } : null, NOW);
          const shown = s ? procedureShownStatus(row, { status: s, procedureName: "x" }, NOW) : effectiveStatus(row, NOW);
          const want = shown === "used" || shown === "surgery_cancelled" ? "accepted" : shown === "superseded" ? null : shown;
          expect(got, `${status} ${validUntil?.toISOString()} ${s}`).toBe(want);
          // The SQL's rule, as written in ./_lib/dashboard.ts, stated once more.
          const sql =
            status === "superseded"
              ? null
              : status === "accepted" && s && ["completed", "cancelled"].includes(s)
                ? "accepted"
                : status === "accepted" && validUntil && validUntil.getTime() <= NOW.getTime()
                  ? "expired"
                  : status;
          expect(sql, `the SQL rule: ${status} ${validUntil?.toISOString()} ${s}`).toBe(got);
          if (got === "accepted") expect(shown === "expired").toBe(false);
        }
  });

  test("the filters keep ids, enums and days only; anything else is dropped", () => {
    const f = parseDashboardFilters(
      { patient: "12", doctor: "Dr Ravi", type: "procedure", status: "expired", from: "2026-10-31", to: "2026-10-01" },
      (v) => parseId(v)
    );
    expect(f.patientId).toBe(12);
    expect(f.doctorId).toBeUndefined();
    expect(f.kind).toBe("procedure");
    expect(f.status).toBe("expired");
    // A range given backwards is swapped.
    expect(dashboardDayValue(f.from!)).toBe("2026-10-01");
    expect(dashboardDayValue(f.to!)).toBe("2026-10-31");
    expect(parseDashboardFilters({ type: "hospital", status: "superseded", from: "2026-02-30", patient: "x1" }, (v) => parseId(v))).toEqual({
      patientId: undefined,
      doctorId: undefined,
      kind: undefined,
      status: undefined,
      from: undefined,
      to: undefined,
    });
    expect(dashboardHref(f, 2)).toBe("/consents?patient=12&type=procedure&status=expired&from=2026-10-01&to=2026-10-31&page=2");
    expect(dashboardHref({})).toBe("/consents");
    expect(DASHBOARD_PAGE_SIZE).toBe(50);
  });

  test("a status or a doctor narrows the list to general and procedure consents; the type to one kind", () => {
    const all = [...DASHBOARD_KINDS];
    expect(dashboardKindsShown(all, {})).toEqual(all);
    expect(dashboardKindsShown(all, { status: "pending" })).toEqual(["general", "procedure"]);
    expect(dashboardKindsShown(all, { doctorId: 4 })).toEqual(["general", "procedure"]);
    expect(dashboardKindsShown(all, { kind: "valuables" })).toEqual(["valuables"]);
    expect(dashboardKindsShown(["general", "valuables", "report_delivery"], { kind: "procedure" })).toEqual([]);
  });

  test("B6: the front desk, nurses, medical records and the administrator open it from their menu; no one else", () => {
    const roles = Object.keys(NAV_BY_ROLE) as Role[];
    // Not a doctor (owner, 13 Nov 2026, hospital feedback round 1, 1.1).
    expect([...CONSENTS_DASHBOARD_ROLES].sort()).toEqual(["admin", "front_desk", "mrd", "nurse"]);
    for (const role of roles) {
      const opens = (CONSENTS_DASHBOARD_ROLES as readonly string[]).includes(role);
      expect(NAV_BY_ROLE[role].some((i) => i.href === "/consents"), `${role} menu`).toBe(opens);
      expect(canAccess(role, "/consents"), `${role} opens /consents`).toBe(opens);
      if (!opens) expect(consentsDashboardKinds(role), role).toEqual([]);
    }
    // Each kind only to the roles that open it (B5): never a procedure consent to the front desk.
    expect(consentsDashboardKinds("front_desk")).toEqual(["general", "valuables", "report_delivery"]);
    for (const role of ["nurse", "mrd", "admin"] as const) expect(consentsDashboardKinds(role), role).toEqual([...DASHBOARD_KINDS]);
    // The doctor keeps every consent screen but the dashboard: the detail pages, the new-consent forms and the prints.
    expect(canAccess("doctor", "/consents")).toBe(false);
    for (const path of ["/consents/general/3", "/consents/procedure/3", "/patients/7/consents/procedure/new", "/print/consent-procedure/3", "/print/consent-general/3"])
      expect(canAccess("doctor", path), path).toBe(true);
    // The new menu entry opens nothing else: a procedure consent stays closed to the front desk.
    expect(canAccess("front_desk", "/consents/procedure/3")).toBe(false);
    expect(canAccess("front_desk", "/consents/general/3")).toBe(true);
  });
});

/* ── The disposable schema's database (opt-in, as tests/procedure-consent.spec.ts) ── */

const SCHEMA = process.env.MIG_SCHEMA ?? "";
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
 * Only a disposable mig_* schema (never mig_test, never public), named a second
 * time in PROCEDURE_CONSENT_DB_SCHEMA (the consent specs' shared opt-in, which
 * the harness sets), on the dev database, with a local server under test.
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

/* ── The run ─────────────────────────────────────────────────────────────── */

const ADDRESS = "No. 9, Kamarajar Salai, Madurai 625009";
let a: Registered;
let b: Registered;
let cc: Registered;
let doctorId = 0;
/** The rows written for patient A, by name. */
const ids = { g1: 0, g2: 0, p1: 0, p2: 0, p3: 0, s1: 0, s2: 0, s3: 0, v1: 0, r1: 0, g3: 0, g4: 0, g5: 0 };

async function open(page: Page, href: string): Promise<void> {
  await page.goto(href);
  await pageShown(page);
}

async function tiles(page: Page): Promise<Record<DashboardStatus, number>> {
  const region = page.getByRole("region", { name: "Consent totals" });
  await expect(region).toBeVisible();
  const out = {} as Record<DashboardStatus, number>;
  for (const s of DASHBOARD_STATUSES) {
    const text = (await region.locator("li").filter({ has: page.locator(`[data-tile="${s}"]`) }).innerText()).replace(/,/g, "");
    out[s] = Number(/\d+/.exec(text)?.[0] ?? NaN);
  }
  return out;
}

async function total(page: Page): Promise<number> {
  return Number(await page.locator("[data-dashboard-total]").innerText());
}

async function rows(page: Page): Promise<string[]> {
  return page.locator("tr[data-dashboard-row]").evaluateAll((trs) => trs.map((t) => t.getAttribute("data-dashboard-row") ?? ""));
}

async function actionsOf(page: Page, key: string): Promise<string[]> {
  return page.locator(`tr[data-dashboard-row="${key}"] [data-row-action]`).evaluateAll((as) => as.map((x) => x.getAttribute("data-row-action") ?? ""));
}

const tilesOf = (t: Partial<Record<DashboardStatus, number>>) => ({ pending: 0, accepted: 0, declined: 0, revoked: 0, expired: 0, ...t });

test("set-up: three synthetic patients; their consents, surgeries, valuables and report delivery written into the disposable schema", async ({ page }) => {
  test.skip(!DB, NO_DB);
  await signInAs(page, "front_desk");
  a = await registerPatient(page, { name: `Kalaivani Murugan ${RUN.slice(-4)}`, age: "52", sex: "Female", phone: `66${RUN}`, address: ADDRESS });
  b = await registerPatient(page, { name: `Senthil Arumugam ${RUN.slice(-4)}`, age: "47", sex: "Male", phone: `67${RUN}`, address: ADDRESS });
  cc = await registerPatient(page, { name: `Bhuvana Ramasamy ${RUN.slice(-4)}`, age: "29", sex: "Female", phone: `68${RUN}`, address: ADDRESS });
  await withClient(async (c) => {
    const one = async (q: string, v: unknown[] = []) => Number((await c.query(q, v)).rows[0].id);
    doctorId = await one(`select id from ${T("app_user")} where role = 'doctor' order by id limit 1`);
    const desk = await one(`select id from ${T("app_user")} where role = 'front_desk' order by id limit 1`);
    const surgeon = await one(`select id from ${T("consultant")} order by id limit 1`);
    const [A, B, C] = [Number(a.id), Number(b.id), Number(cc.id)];
    const scope = `{"consultation_examination": true, "routine_treatment": true, "information_storage": true}`;
    const G = `insert into ${T("general_consent")} (patient_id, created_by, created_at, consent_version, consent_text, scope, status`;
    const gv = [GENERAL_CONSENT.version, GENERAL_CONSENT.text, scope];
    await c.query("begin");
    // A: revoked ten days ago; then re-consented (it names the revoked one), accepted by a doctor's login (no visit), expired yesterday.
    ids.g1 = await one(
      `${G}, signer_type, signer_name, witness_name, signed_at, attested_by, decided_at, decided_by, valid_until, revoked_at, revoked_by, revoke_reason, revocation_signer_name, patient_age_at_signing, lacks_capacity)
       values ($1, $2, now() - interval '10 days', $3, $4, $5::jsonb, 'revoked', 'patient', $6, 'Saroja Devi', now() - interval '10 days', $2, now() - interval '10 days', $2,
               now() + interval '355 days', now() - interval '9 days', $2, 'Patient asked to withdraw', $6, 52, false) returning id`,
      [A, desk, ...gv, a.name]
    );
    ids.g2 = await one(
      `${G}, signer_type, signer_name, witness_name, signed_at, attested_by, decided_at, decided_by, valid_until, supersedes_id, patient_age_at_signing, lacks_capacity)
       values ($1, $2, now() - interval '2 hours', $3, $4, $5::jsonb, 'accepted', 'patient', $6, 'Saroja Devi', now() - interval '2 hours', $2, now() - interval '2 hours', $2, now() - interval '1 day', $7, 52, false) returning id`,
      [A, doctorId, ...gv, a.name, ids.g1]
    );
    const S = `insert into ${T("surgery")} (patient_id, procedure_name, surgeon_id, specialty, created_at, status) values ($1, $2, $3, 'General Surgery', now(), $4) returning id`;
    ids.s1 = await one(S, [A, `Laparoscopic cholecystectomy ${RUN.slice(-4)}`, surgeon, "tentative"]);
    // Scheduled and completed cases were found fit and have a slot (the surgery table's own checks); a night slot in a test theatre.
    const fit = `insert into ${T("surgery")} (patient_id, procedure_name, surgeon_id, specialty, created_at, status, decision, decision_notes, decision_by, decision_at, theatre, scheduled_at, duration_minutes)
      values ($1, $2, $3, 'General Surgery', now() - interval '45 days', $4, 'fit', 'Fit for surgery', $5, now() - interval '45 days', 'Test Theatre (dashboard)', date_trunc('day', now()) + $6::interval, 60) returning id`;
    ids.s2 = await one(fit, [A, `Inguinal hernia repair ${RUN.slice(-4)}`, surgeon, "completed", doctorId, "-20 days 3 hours"]);
    ids.s3 = await one(fit, [A, `Excision of lipoma ${RUN.slice(-4)}`, surgeon, "scheduled", doctorId, "60 days 3 hours"]);
    // Every case the app plans carries its status moves (surgery_event), which the case record's Status History draws
    // and other specs read (surgery-record-redesign opens the first case on the list): these get the moves the app writes.
    const E = `insert into ${T("surgery_event")} (surgery_id, from_status, to_status, detail, at, by_user)
      select id, $2, $3, $4::jsonb, case $5 when 'planned' then created_at when 'decided' then decision_at else scheduled_at end, $6
      from ${T("surgery")} where id = $1`;
    type Move = [number, string | null, string, string | null, "planned" | "decided" | "done"];
    const moves: Move[] = [
      [ids.s1, null, "tentative", null, "planned"],
      ...[ids.s2, ids.s3].flatMap((s): Move[] => [
        [s, null, "tentative", null, "planned"],
        [s, "tentative", "under_review", null, "decided"],
        [s, "under_review", "fit", JSON.stringify({ decision: "fit" }), "decided"],
        [s, "fit", "scheduled", null, "decided"],
      ]),
      [ids.s2, "scheduled", "completed", null, "done"],
    ];
    for (const [s, from, to, detail, when] of moves) await c.query(E, [s, from, to, detail, when, doctorId]);
    const P = `insert into ${T("procedure_consent")} (patient_id, created_by, created_at, surgery_id, procedure_name, purpose, benefits, risks, alternatives, consent_version, consent_text, doctor_user_id, status`;
    const pv = ["Treat the condition", "Relief of symptoms", "Bleeding, infection, pain", "Watchful waiting", PROCEDURE_CONSENT_ACK.version, PROCEDURE_CONSENT_ACK.text];
    const name = async (s: number) => String((await c.query(`select procedure_name from ${T("surgery")} where id = $1`, [s])).rows[0].procedure_name);
    ids.p1 = await one(`${P}) values ($1, $2, now() - interval '1 hour', $3, $4, $5, $6, $7, $8, $9, $10, $2, 'pending') returning id`, [A, doctorId, ids.s1, await name(ids.s1), ...pv]);
    const accepted = `, signer_type, signer_name, witness_name, signed_at, attested_by, doctor_signed_at, decided_at, decided_by, valid_until, patient_age_at_signing, lacks_capacity)
       values ($1, $2, now() - interval '40 days', $3, $4, $5, $6, $7, $8, $9, $10, $2, 'accepted', 'patient', $11, 'Saroja Devi', now() - interval '40 days', $2, now() - interval '40 days', now() - interval '40 days', $2, now() - interval '10 days', 52, false) returning id`;
    // Used: its surgery is completed, so it stays accepted though its 30 days have passed. Expired: the surgery is still to come.
    ids.p2 = await one(`${P}${accepted}`, [A, doctorId, ids.s2, await name(ids.s2), ...pv, a.name]);
    ids.p3 = await one(`${P}${accepted}`, [A, doctorId, ids.s3, await name(ids.s3), ...pv, a.name]);
    ids.v1 = await one(
      `insert into ${T("valuables_declaration")} (patient_id, created_by, signer_type, signer_name, witness_name, signed_at, attested_by, acknowledgement_version, acknowledgement_text)
       values ($1, $2, 'patient', $3, 'Saroja Devi', now(), $2, $4, $5) returning id`,
      [A, desk, a.name, VALUABLES_ACK.version, VALUABLES_ACK.text]
    );
    await c.query(
      `insert into ${T("valuables_item")} (declaration_id, item_type, description, quantity, disposition) values ($1, 'watch', 'Steel wrist watch', 1, 'retained_by_patient')`,
      [ids.v1]
    );
    ids.r1 = await one(
      `insert into ${T("report_delivery_consent")} (patient_id, created_by, scope, method, consent_version, consent_text, signer_type, signer_name, signed_at, attested_by, patient_age_at_signing, lacks_capacity)
       values ($1, $2, 'all', 'collect_in_person', $3, $4, 'patient', $5, now(), $2, 52, false) returning id`,
      [A, desk, REPORT_DELIVERY_CONSENT.version, REPORT_DELIVERY_CONSENT.text, a.name]
    );
    // B: declined, then a new pending one. C: accepted and valid.
    ids.g3 = await one(
      `${G}, decided_at, decided_by, decline_reason) values ($1, $2, now() - interval '3 days', $3, $4, $5::jsonb, 'declined', now() - interval '3 days', $2, 'Wished to discuss with family') returning id`,
      [B, desk, ...gv]
    );
    ids.g4 = await one(`${G}) values ($1, $2, now(), $3, $4, $5::jsonb, 'pending') returning id`, [B, desk, ...gv]);
    ids.g5 = await one(
      `${G}, signer_type, signer_name, witness_name, signed_at, attested_by, decided_at, decided_by, valid_until, patient_age_at_signing, lacks_capacity)
       values ($1, $2, now(), $3, $4, $5::jsonb, 'accepted', 'patient', $6, 'Saroja Devi', now(), $2, now(), $2, now() + interval '365 days', 29, false) returning id`,
      [C, desk, ...gv, cc.name]
    );
    await c.query("commit");
  });
});

test("1: the administrator: one patient's tiles, each tile equal to its list, the same rule as the database's, read-only actions", async ({ page }) => {
  test.skip(!DB, NO_DB);
  await signInAs(page, "admin");
  await open(page, `/consents?patient=${a.id}`);
  await expect(page.getByRole("heading", { name: "Consents", exact: true })).toBeVisible();
  await expect(page.locator("[data-dashboard-patient]")).toContainText(a.name);
  // A used procedure consent (completed surgery) is accepted, never expired; the expired general and procedure ones are not accepted.
  expect(await tiles(page)).toEqual(tilesOf({ pending: 1, accepted: 1, revoked: 1, expired: 2 }));
  expect(await total(page)).toBe(7);
  expect((await rows(page)).sort()).toEqual(
    [`general:${ids.g1}`, `general:${ids.g2}`, `procedure:${ids.p1}`, `procedure:${ids.p2}`, `procedure:${ids.p3}`, `valuables:${ids.v1}`, `report_delivery:${ids.r1}`].sort()
  );
  await expect(page.locator(`tr[data-dashboard-row="procedure:${ids.p2}"] [data-dashboard-status]`)).toHaveText("Accepted – used");
  await expect(page.locator(`tr[data-dashboard-row="general:${ids.g2}"] [data-dashboard-status]`)).toHaveAttribute("data-dashboard-status", "expired");
  await expect(page.locator(`tr[data-dashboard-row="general:${ids.g2}"]`)).toContainText(generalConsentNo(ids.g2));

  // Each tile's count is the list's total under that status (expired included), for the patient.
  const mine = await tiles(page);
  for (const s of DASHBOARD_STATUSES) {
    await open(page, `/consents?patient=${a.id}&status=${s}`);
    expect(await total(page), `patient A, ${s}`).toBe(mine[s]);
    expect(await tiles(page), `the tiles ignore the status filter (${s})`).toEqual(mine);
    if (mine[s] > 0)
      for (const st of await page.locator("tr[data-dashboard-row] [data-dashboard-status]").evaluateAll((e) => e.map((x) => x.getAttribute("data-dashboard-status"))))
        expect(st).toBe(s);
  }

  // And for every record: the tiles equal the list's totals, and the rule computed here from the database.
  await open(page, "/consents");
  const every = await tiles(page);
  const counted = await withClient(async (c) => {
    const now = new Date();
    const out = tilesOf({});
    const g = await c.query(`select status, valid_until from ${T("general_consent")}`);
    for (const r of g.rows) {
      const s = dashboardStatus({ status: r.status, validUntil: r.valid_until }, null, now);
      if (s) out[s]++;
    }
    const p = await c.query(`select p.status, p.valid_until, s.status as surgery from ${T("procedure_consent")} p join ${T("surgery")} s on s.id = p.surgery_id`);
    for (const r of p.rows) {
      const s = dashboardStatus({ status: r.status, validUntil: r.valid_until }, { status: r.surgery }, now);
      if (s) out[s]++;
    }
    return out;
  });
  expect(every, "the tiles equal dashboardStatus() over every row in the database").toEqual(counted);
  for (const s of DASHBOARD_STATUSES) {
    await open(page, `/consents?status=${s}`);
    expect(await total(page), `every record, ${s}`).toBe(every[s]);
  }

  // Read only: view, print and history; never revoke or re-consent.
  await open(page, `/consents?patient=${a.id}`);
  for (const key of [`general:${ids.g2}`, `procedure:${ids.p3}`, `report_delivery:${ids.r1}`, `valuables:${ids.v1}`])
    expect(await actionsOf(page, key), key).toEqual(["view", "print", "history"]);
  await page.getByRole("link", { name: `History of ${generalConsentNo(ids.g2)}` }).click();
  await page.waitForURL(new RegExp(`/consents/general/${ids.g2}#consent-history$`));
  await expect(page.locator("#consent-history")).toBeVisible();
  // The address never carries a name.
  expect(page.url()).not.toContain(encodeURIComponent(a.name.split(" ")[0]));
});

test("2: the front desk: no procedure consent, even asked for; Revoke and Re-consent where the desk may, on the consent's own form", async ({ page }) => {
  test.skip(!DB, NO_DB);
  await signInAs(page, "front_desk");
  await open(page, `/consents?patient=${a.id}`);
  expect(await tiles(page)).toEqual(tilesOf({ revoked: 1, expired: 1 }));
  expect((await rows(page)).sort()).toEqual([`general:${ids.g1}`, `general:${ids.g2}`, `valuables:${ids.v1}`, `report_delivery:${ids.r1}`].sort());
  await expect(page.locator('select[name="type"] option[value="procedure"]')).toHaveCount(0);
  await open(page, `/consents?patient=${a.id}&type=procedure`);
  expect(await rows(page)).toEqual([]);
  await expect(page.getByRole("region", { name: "Consent totals" })).toHaveCount(0);

  await open(page, `/consents?patient=${a.id}`);
  expect(await actionsOf(page, `general:${ids.g2}`)).toEqual(["view", "print", "history", "reconsent"]);
  // G1 was revoked and is already replaced (G2 names it): nothing more to start from it.
  expect(await actionsOf(page, `general:${ids.g1}`)).toEqual(["view", "print", "history"]);
  expect(await actionsOf(page, `report_delivery:${ids.r1}`)).toEqual(["view", "print", "history", "revoke"]);
  expect(await actionsOf(page, `valuables:${ids.v1}`)).toEqual(["view", "print", "history"]);
  await page.getByRole("link", { name: `Re-consent ${generalConsentNo(ids.g2)}` }).click();
  await page.waitForURL(new RegExp(`/consents/general/${ids.g2}#reconsent$`));
  await expect(page.locator("form#reconsent")).toBeVisible();
  await open(page, `/consents?patient=${a.id}`);
  await page.getByRole("link", { name: `Revoke ${reportDeliveryNo(ids.r1)}` }).click();
  await page.waitForURL(new RegExp(`/report-delivery/${ids.r1}#revoke-consent$`));
  await expect(page.locator("form#revoke-consent")).toBeVisible();
});

test("3: a nurse: the doctor, type and date filters; a typed UHID becomes the patient's id. A doctor: no dashboard; Re-consent on an expired procedure consent from the record", async ({ page }) => {
  test.skip(!DB, NO_DB);
  // The dashboard is the nurse's (and the desk's, records' and administrator's), not a doctor's (owner, 13 Nov 2026).
  await signInAs(page, "nurse");
  // Doctor: the procedure consents' doctor, and the general consent created by that doctor's login with no visit.
  await open(page, `/consents?patient=${a.id}&doctor=${doctorId}`);
  expect((await rows(page)).sort()).toEqual([`general:${ids.g2}`, `procedure:${ids.p1}`, `procedure:${ids.p2}`, `procedure:${ids.p3}`].sort());
  expect(await tiles(page)).toEqual(tilesOf({ pending: 1, accepted: 1, expired: 2 }));
  await expect(page.getByText(/^Doctor: Procedure consents: the consenting doctor\./)).toBeVisible();

  await open(page, `/consents?patient=${a.id}&type=valuables`);
  expect(await rows(page)).toEqual([`valuables:${ids.v1}`]);
  await expect(page.getByRole("region", { name: "Consent totals" })).toHaveCount(0);

  const today = new Date();
  const day = (n: number) => dashboardDayValue(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n));
  // Recorded in the last three days: not the revoked one (ten days ago) nor the two signed forty days ago.
  await open(page, `/consents?patient=${a.id}&from=${day(-3)}`);
  expect((await rows(page)).sort()).toEqual([`general:${ids.g2}`, `procedure:${ids.p1}`, `valuables:${ids.v1}`, `report_delivery:${ids.r1}`].sort());
  expect(await tiles(page)).toEqual(tilesOf({ pending: 1, expired: 1 }));
  await open(page, `/consents?patient=${a.id}&to=${day(-5)}`);
  expect((await rows(page)).sort()).toEqual([`general:${ids.g1}`, `procedure:${ids.p2}`, `procedure:${ids.p3}`].sort());
  expect(await total(page)).toBe(3);

  // A UHID typed in the filter: the address then carries the patient's id only.
  await open(page, "/consents");
  await page.locator('input[name="uhid"]').fill(b.uhid.toLowerCase());
  await page.getByRole("button", { name: "Apply" }).click();
  await page.waitForURL(new RegExp(`/consents\\?patient=${b.id}$`));
  await pageShown(page);
  expect(page.url()).not.toMatch(/uhid|RFH/i);
  await expect(page.locator("[data-dashboard-patient]")).toContainText(b.uhid);
  expect((await rows(page)).sort()).toEqual([`general:${ids.g3}`, `general:${ids.g4}`].sort());
  expect(await tiles(page)).toEqual(tilesOf({ pending: 1, declined: 1 }));
  // A UHID that names no patient: a notice; the UHID is sent by POST and never reaches the address.
  await open(page, `/consents?type=general`);
  await page.locator('input[name="uhid"]').fill("RFH/1999/00000");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText(DASHBOARD_MESSAGES.unknownUhid)).toBeVisible();
  await page.waitForURL(/\/consents\?type=general$/);
  expect(page.url()).not.toMatch(/uhid|RFH/i);
  // An old address that carried a UHID is not looked up and not echoed.
  await open(page, "/consents?uhid=RFH%2F1999%2F00000");
  await expect(page.locator('input[name="uhid"]')).toHaveValue("");

  // A doctor: no Consents menu entry, and the dashboard is refused by address.
  await signInAs(page, "doctor");
  await expect(page.locator('nav a[href="/consents"]')).toHaveCount(0);
  await page.goto(`/consents?patient=${a.id}`);
  await expect(page.getByText("No access to this screen").first()).toBeVisible();
  await expect(page.locator("tr[data-dashboard-row]")).toHaveCount(0);
  // The record's Consents & History tab lists the procedure consents with their View links.
  await open(page, `/patients/${a.id}?tab=consents`);
  for (const id of [ids.p1, ids.p2, ids.p3]) await expect(page.locator(`[data-procedure-consent-row="${id}"]`)).toContainText(procedureConsentNo(id));
  // A used consent (completed surgery) and a pending one: nothing to replace.
  for (const id of [ids.p1, ids.p2]) {
    await open(page, `/consents/procedure/${id}`);
    await expect(page.getByRole("link", { name: "Write New Consent" }), `procedure ${id}`).toHaveCount(0);
  }
  // A doctor views a valuables declaration but does not print its receipt (B5).
  await open(page, `/valuables/${ids.v1}`);
  await expect(page.getByRole("link", { name: "Print Receipt" })).toHaveCount(0);
  // Re-consent on the expired one, from the record's View link: a new consent for its surgery.
  await open(page, `/patients/${a.id}?tab=consents`);
  await page.locator(`[data-procedure-consent-row="${ids.p3}"]`).getByRole("link", { name: "View" }).click();
  await page.waitForURL(new RegExp(`/consents/procedure/${ids.p3}$`));
  await pageShown(page);
  await page.getByRole("link", { name: "Write New Consent" }).click();
  await page.waitForURL(new RegExp(`/patients/${a.id}/consents/procedure/new\\?surgery=${ids.s3}$`));
  await pageShown(page);
});

test("4: a nurse and medical records: what each may do per row", async ({ page }) => {
  test.skip(!DB, NO_DB);
  await signInAs(page, "nurse");
  await open(page, `/consents?patient=${cc.id}`);
  expect(await rows(page)).toEqual([`general:${ids.g5}`]);
  expect(await tiles(page)).toEqual(tilesOf({ accepted: 1 }));
  expect(await actionsOf(page, `general:${ids.g5}`)).toEqual(["view", "print", "history", "revoke"]);
  await open(page, `/consents?patient=${a.id}`);
  // A procedure consent is revoked and rewritten by a doctor only.
  expect(await actionsOf(page, `procedure:${ids.p3}`)).toEqual(["view", "print", "history"]);
  expect(await actionsOf(page, `report_delivery:${ids.r1}`)).toEqual(["view", "print", "history"]);

  await signInAs(page, "mrd");
  await open(page, "/consents");
  await open(page, `/consents?patient=${a.id}`);
  for (const key of await rows(page)) expect(await actionsOf(page, key), key).toEqual(["view", "print", "history"]);
  expect(await tiles(page)).toEqual(tilesOf({ pending: 1, accepted: 1, revoked: 1, expired: 2 }));
});

test("5: the laboratory, radiology, pharmacy, billing and insurance desks are refused and have no menu entry", async ({ page }) => {
  for (const role of ["lab", "radiology", "pharmacy", "billing", "insurance"] as const) {
    await signInAs(page, role);
    await expect(page.locator('nav a[href="/consents"]'), role).toHaveCount(0);
    await page.goto("/consents");
    await expect(page.getByText("No access to this screen").first(), role).toBeVisible();
    await expect(page.locator("tr[data-dashboard-row]")).toHaveCount(0);
  }
});

test("6: a table on a tablet and up with at least 12px spare, stacked on a phone; nothing scrolls sideways", async ({ page }) => {
  test.skip(!DB, NO_DB);
  // The administrator sees every kind, as the doctor did before the dashboard left the doctor's menu (13 Nov 2026).
  await signInAs(page, "admin");
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, `/consents?patient=${a.id}`);
    const m = await page.evaluate(() => {
      const t = document.querySelector('table[aria-label="Consents"]') as HTMLTableElement;
      const display = getComputedStyle(t).display;
      const w = t.getBoundingClientRect().width;
      t.style.width = "min-content";
      const min = t.getBoundingClientRect().width;
      t.style.width = "";
      return { display, spare: w - min, page: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    expect(m.page, `${width}: no sideways scroll`).toBeLessThanOrEqual(0);
    if (width >= 768) {
      expect(m.display, `${width}: a table`).toBe("table");
      expect(m.spare, `${width}: spare in the card`).toBeGreaterThanOrEqual(12);
    } else expect(m.display, `${width}: stacked`).toBe("block");
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  // Valuables numbers are listed too, under their own numbering.
  expect(valuablesNo(ids.v1)).toMatch(/\d/);
});
