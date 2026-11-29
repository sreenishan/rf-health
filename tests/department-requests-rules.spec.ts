import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, test } from "@playwright/test";
import { ACTION_ROLES } from "../src/lib/action-roles";
import { DEPARTMENT_REQUEST_ACTIONS, DEPARTMENT_REQUEST_STATUSES, DEPARTMENT_REQUEST_STEP_ROLES } from "../src/lib/db/schema";
import { nextStop, type ChainPerson } from "../src/lib/requests";
import {
  AFTER_WITHDRAW,
  DEPT_ACTION_LABEL,
  DEPT_AMOUNT_MAX,
  DEPT_AMOUNT_MIN,
  DEPT_STATUS_LABEL,
  ITEM_MAX,
  ITEM_MIN,
  JUSTIFICATION_MAX,
  JUSTIFICATION_MIN,
  QUANTITY_MAX,
  QUANTITY_MIN,
  actedSince,
  afterCheck,
  afterDecision,
  afterSubmit,
  approvalIsFinal,
  atAdministrator,
  mayCheck,
  mayDecideDept,
  mayResubmitDept,
  mayViewDept,
  readComment,
  readDeptAmount,
  readDeptRequestInput,
  readQuantity,
  replacementAssetRefusal,
  waitingWords,
  withdrawDeptRefusal,
  type DeptRequestInput,
} from "../src/lib/department-requests";

/**
 * Department requests (owner decisions, 29 Nov 2026; migration 0033): the
 * pure rules of @/lib/department-requests, and the shape of the actions in
 * src/app/actions/department-requests.ts read from their source. No server,
 * no database. The browser journey is tests/department-requests.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8").replace(/\r\n/g, "\n");
const SQL = read("drizzle/0033_operations_modules.sql");

/* ── Validation matches the SQL CHECKs ───────────────────────────────────── */

const base: DeptRequestInput = {
  kind: "new_item",
  assetId: null,
  itemName: "Pulse oximeter",
  quantity: "2",
  amount: "4,500",
  justification: "The ward has one oximeter for 16 beds.",
  urgency: "routine",
};
const ok = (over: Partial<DeptRequestInput>) => readDeptRequestInput({ ...base, ...over });

test("the limits are the numbers in the department_request CHECKs of 0033", () => {
  expect(SQL).toContain(`char_length(btrim("item_name")) BETWEEN ${ITEM_MIN} AND ${ITEM_MAX}`);
  expect(SQL).toContain(`"quantity" BETWEEN ${QUANTITY_MIN} AND ${QUANTITY_MAX}`);
  expect(SQL).toContain(`"estimated_amount" BETWEEN ${DEPT_AMOUNT_MIN} AND ${DEPT_AMOUNT_MAX}`);
  expect(SQL).toContain(`char_length(btrim("justification")) BETWEEN ${JUSTIFICATION_MIN} AND ${JUSTIFICATION_MAX}`);
  expect(SQL).toContain(`("kind" = 'replacement' AND "asset_id" IS NOT NULL) OR ("kind" = 'new_item' AND "asset_id" IS NULL)`);
  expect(SQL).toContain(`"comment" IS NULL OR char_length(btrim("comment")) BETWEEN 1 AND 1000`);
  expect(SQL).toContain(`char_length(btrim("problem")) BETWEEN 3 AND 1000`);
  // Every status, action and role the rules name is one the database accepts.
  expect(Object.keys(DEPT_STATUS_LABEL).sort()).toEqual([...DEPARTMENT_REQUEST_STATUSES].sort());
  expect(Object.keys(DEPT_ACTION_LABEL).sort()).toEqual([...DEPARTMENT_REQUEST_ACTIONS].sort());
  for (const s of DEPARTMENT_REQUEST_STATUSES) expect(SQL).toContain(`'${s}'`);
  for (const r of DEPARTMENT_REQUEST_STEP_ROLES) expect(SQL).toContain(`'${r}'`);
});

test("a valid new item reads to the values the database stores", () => {
  const r = ok({ itemName: "  Pulse   oximeter ", justification: "  The ward has one oximeter\tfor 16 beds.  " });
  expect(r).toEqual({
    ok: true,
    value: { kind: "new_item", assetId: null, itemName: "Pulse oximeter", quantity: 2, estimatedAmount: 4500, justification: "The ward has one oximeter for 16 beds.", urgency: "routine" },
  });
});

test("a new item never carries an asset; a replacement must name one", () => {
  const n = ok({ assetId: 7 });
  expect(n.ok && n.value.assetId).toBeNull();
  expect(ok({ kind: "replacement", assetId: null })).toEqual({ ok: false, error: "Choose the asset to replace." });
  const r = ok({ kind: "replacement", assetId: 7 });
  expect(r.ok && r.value.assetId).toBe(7);
  expect(ok({ kind: "purchase" }).ok).toBe(false);
});

test("item name: 2 to 160 characters after trimming", () => {
  expect(ok({ itemName: " A " }).ok).toBe(false);
  expect(ok({ itemName: "AB" }).ok).toBe(true);
  expect(ok({ itemName: "x".repeat(160) }).ok).toBe(true);
  expect(ok({ itemName: "x".repeat(161) }).ok).toBe(false);
});

test("quantity: a whole number from 1 to 10,000", () => {
  expect(readQuantity("1")).toBe(1);
  expect(readQuantity("10,000")).toBe(10_000);
  expect(readQuantity("10001")).toBeNull();
  expect(readQuantity("0")).toBeNull();
  expect(readQuantity("1.5")).toBeNull();
  expect(readQuantity("-2")).toBeNull();
  expect(readQuantity("")).toBeNull();
  expect(ok({ quantity: "0" }).ok).toBe(false);
});

test("estimated amount: whole rupees from ₹1 to ₹100 crore, required", () => {
  expect(readDeptAmount("₹ 1,00,00,00,000")).toBe(1_000_000_000);
  expect(readDeptAmount("1000000001")).toBeNull();
  expect(readDeptAmount("0")).toBeNull();
  expect(readDeptAmount("12.50")).toBeNull();
  expect(readDeptAmount("")).toBe("");
  expect(ok({ amount: "" }).ok).toBe(false);
  expect(ok({ amount: "1" }).ok).toBe(true);
});

test("justification: 10 to 1000 characters after trimming", () => {
  expect(ok({ justification: "  short   " }).ok).toBe(false);
  expect(ok({ justification: "0123456789" }).ok).toBe(true);
  expect(ok({ justification: "x".repeat(1000) }).ok).toBe(true);
  expect(ok({ justification: "x".repeat(1001) }).ok).toBe(false);
});

test("urgency: routine or urgent", () => {
  expect(ok({ urgency: "urgent" }).ok).toBe(true);
  expect(ok({ urgency: "" }).ok).toBe(false);
  expect(ok({ urgency: "asap" }).ok).toBe(false);
});

test("a replacement's asset: of the department, and not disposed", () => {
  expect(replacementAssetRefusal(undefined, 1)).toMatch(/Choose the asset/);
  expect(replacementAssetRefusal({ departmentId: 2, status: "in_use" }, 1)).toMatch(/not in this department/);
  expect(replacementAssetRefusal({ departmentId: 1, status: "disposed" }, 1)).toMatch(/disposed/);
  expect(replacementAssetRefusal({ departmentId: 1, status: "in_store" }, 1)).toBeNull();
});

test("comments: required to say repairable (3+ characters), to reject and to return; at most 1000", () => {
  expect(readComment("", null)).toEqual({ ok: true, comment: null });
  expect(readComment("ok", "repairable").ok).toBe(false);
  expect(readComment("Belt worn; replace the belt", "repairable")).toEqual({ ok: true, comment: "Belt worn; replace the belt" });
  expect(readComment("  ", "reject").ok).toBe(false);
  expect(readComment("", "return").ok).toBe(false);
  expect(readComment("x".repeat(1001), null).ok).toBe(false);
});

/* ── The route ───────────────────────────────────────────────────────────── */

const RAISER = 100;
/**
 * A reporting line: 1 Staff Nurse (the raiser's record, login 100) -> 2 Ward
 * Sister (₹5,000) -> 3 Nursing Superintendent (₹10,000) -> 4 Hospital
 * Administrator's record (no limit). Login ids are staff id + 10.
 */
function line(over: Partial<Record<number, Partial<ChainPerson>>> = {}): Map<number, ChainPerson> {
  const people: ChainPerson[] = [
    { id: 1, name: "Shalini", designation: "Staff Nurse", status: "active", reportsTo: 2, userId: RAISER, userActive: true, approvalLimit: null },
    { id: 2, name: "Revathi", designation: "Ward Sister", status: "active", reportsTo: 3, userId: 12, userActive: true, approvalLimit: 5_000 },
    { id: 3, name: "Mary", designation: "Nursing Superintendent", status: "active", reportsTo: 4, userId: 13, userActive: true, approvalLimit: 10_000 },
    { id: 4, name: "Raghavendra", designation: "Hospital Administrator", status: "active", reportsTo: null, userId: 14, userActive: true, approvalLimit: null },
  ];
  return new Map(people.map((p) => [p.id, { ...p, ...(over[p.id] ?? {}) }]));
}

test("a replacement goes to the maintenance team first; a new item goes straight to the first approver", () => {
  const stop = nextStop(line(), 2, RAISER);
  expect(afterSubmit("replacement", stop)).toEqual({ status: "maintenance_check", currentApprover: null, decided: false });
  expect(afterSubmit("new_item", stop)).toEqual({ status: "pending", currentApprover: 12, decided: false });
});

test("the maintenance team: confirmed moves on to the first approver; repairable closes it as rejected", () => {
  const stop = nextStop(line(), 2, RAISER);
  expect(afterCheck("replace_confirmed", stop)).toEqual({ status: "pending", currentApprover: 12, decided: false });
  expect(afterCheck("repairable", stop)).toEqual({ status: "rejected", currentApprover: null, decided: true });
});

test("each approver is final within their limit, otherwise it moves up the line", () => {
  const people = line();
  // ₹4,000: the ward sister's ₹5,000 covers it.
  expect(approvalIsFinal(false, 5_000, 4_000)).toBe(true);
  expect(afterDecision("approve", { asAdmin: false, approverLimit: 5_000, amount: 4_000, next: null })).toEqual({ status: "approved", currentApprover: null, decided: true });
  // ₹8,000: above the ward sister's, so on to the Nursing Superintendent, who closes it.
  const next = nextStop(people, 3, RAISER);
  expect(afterDecision("approve", { asAdmin: false, approverLimit: 5_000, amount: 8_000, next })).toEqual({ status: "pending", currentApprover: 13, decided: false });
  expect(approvalIsFinal(false, 10_000, 8_000)).toBe(true);
  // Exactly the limit is within it; one rupee more is not.
  expect(approvalIsFinal(false, 10_000, 10_000)).toBe(true);
  expect(approvalIsFinal(false, 10_000, 10_001)).toBe(false);
  // No limit: never final for a manager.
  expect(approvalIsFinal(false, null, 1)).toBe(false);
  // A non-final approval needs where it goes next.
  expect(() => afterDecision("approve", { asAdmin: false, approverLimit: null, amount: 5, next: null })).toThrow();
});

test("the administrator is always final and is where the line runs out (no login named)", () => {
  expect(approvalIsFinal(true, null, DEPT_AMOUNT_MAX)).toBe(true);
  // Past the top of the line: the administrator, recorded as pending with no login.
  const top = nextStop(line(), null, RAISER);
  expect(top).toEqual({ kind: "admin", skipped: [] });
  const s = afterDecision("approve", { asAdmin: false, approverLimit: null, amount: 50_000, next: top });
  expect(s).toEqual({ status: "pending", currentApprover: null, decided: false });
  expect(atAdministrator(s)).toBe(true);
  expect(waitingWords(s)).toBe("With the administrator");
  expect(waitingWords({ status: "maintenance_check", currentApprover: null })).toBe("With the maintenance team");
  expect(waitingWords({ status: "returned", currentApprover: null })).toBe("With the raiser, for changes");
});

test("leavers, approvers with no login and disabled logins are skipped", () => {
  const people = line({ 2: { status: "left" }, 3: { userId: null } });
  const stop = nextStop(people, 2, RAISER);
  expect(stop.kind).toBe("manager");
  expect(stop.kind === "manager" && stop.userId).toBe(14);
  expect(stop.skipped).toEqual(["Revathi has left", "Mary has no login"]);
  const disabled = nextStop(line({ 2: { userActive: false }, 3: { status: "left" }, 4: { userId: null } }), 2, RAISER);
  expect(disabled).toEqual({ kind: "admin", skipped: ["Revathi's login is disabled", "Mary has left", "Raghavendra has no login"] });
  expect(afterSubmit("new_item", disabled)).toEqual({ status: "pending", currentApprover: null, decided: false });
});

test("reject closes it; return sends it back to the raiser", () => {
  expect(afterDecision("reject", { asAdmin: false, approverLimit: 10, amount: 5, next: null })).toEqual({ status: "rejected", currentApprover: null, decided: true });
  expect(afterDecision("return", { asAdmin: true, approverLimit: null, amount: 5, next: null })).toEqual({ status: "returned", currentApprover: null, decided: false });
  expect(AFTER_WITHDRAW).toEqual({ status: "withdrawn", currentApprover: null, decided: true });
});

test("nobody decides or checks their own request; only the approver it waits on, or the administrator", () => {
  const pending = { raisedBy: RAISER, status: "pending" as const, currentApprover: 12 };
  expect(mayDecideDept({ id: 12, role: "nurse" }, pending)).toBe(true);
  expect(mayDecideDept({ id: 13, role: "nurse" }, pending)).toBe(false);
  expect(mayDecideDept({ id: 99, role: "admin" }, pending)).toBe(true);
  // The raiser never, not even as the administrator or as the approver named.
  expect(mayDecideDept({ id: RAISER, role: "admin" }, pending)).toBe(false);
  expect(mayDecideDept({ id: RAISER, role: "nurse" }, { ...pending, currentApprover: RAISER })).toBe(false);
  // Not while it is with the maintenance team, the raiser, or closed.
  for (const status of ["maintenance_check", "returned", "approved", "rejected", "withdrawn"] as const) {
    expect(mayDecideDept({ id: 99, role: "admin" }, { ...pending, status })).toBe(false);
  }
  const check = { raisedBy: RAISER, status: "maintenance_check" as const, currentApprover: null };
  expect(mayCheck({ id: 50, role: "mrd" }, true, check)).toBe(true);
  expect(mayCheck({ id: 50, role: "mrd" }, false, check)).toBe(false);
  expect(mayCheck({ id: RAISER, role: "nurse" }, true, check)).toBe(false);
  expect(mayCheck({ id: 50, role: "mrd" }, true, { ...check, status: "pending" })).toBe(false);
});

test("the raiser resubmits only a returned request, which starts the route again (maintenance first for a replacement)", () => {
  const returned = { raisedBy: RAISER, status: "returned" as const, currentApprover: null };
  expect(mayResubmitDept({ id: RAISER, role: "nurse" }, returned)).toBe(true);
  expect(mayResubmitDept({ id: 12, role: "nurse" }, returned)).toBe(false);
  expect(mayResubmitDept({ id: RAISER, role: "nurse" }, { ...returned, status: "pending" })).toBe(false);
  const stop = nextStop(line(), 2, RAISER);
  expect(afterSubmit("replacement", stop).status).toBe("maintenance_check");
  expect(afterSubmit("new_item", stop)).toEqual({ status: "pending", currentApprover: 12, decided: false });
  // The steps since the resubmission start from nought, so it may be withdrawn again.
  expect(actedSince([{ action: "raised" }, { action: "replace_confirmed" }, { action: "returned" }, { action: "resubmitted" }])).toBe(0);
});

test("withdraw: while returned, or before anyone acted since it was last submitted", () => {
  expect(withdrawDeptRefusal({ status: "returned" }, 3)).toBeNull();
  expect(withdrawDeptRefusal({ status: "maintenance_check" }, 0)).toBeNull();
  expect(withdrawDeptRefusal({ status: "pending" }, 0)).toBeNull();
  expect(withdrawDeptRefusal({ status: "pending" }, actedSince([{ action: "raised" }, { action: "replace_confirmed" }]))).toMatch(/no longer be withdrawn/);
  expect(withdrawDeptRefusal({ status: "pending" }, actedSince([{ action: "raised" }, { action: "approved" }]))).toMatch(/no longer be withdrawn/);
  expect(withdrawDeptRefusal({ status: "approved" }, 0)).toMatch(/Nothing to withdraw/);
});

test("who may open a request", () => {
  const r = { raisedBy: RAISER, status: "pending" as const, currentApprover: 12 };
  const none = { allRequests: false, maintenanceTeam: false, headsDepartment: false, acted: false };
  expect(mayViewDept({ id: RAISER, role: "nurse" }, none, r)).toBe(true);
  expect(mayViewDept({ id: 12, role: "nurse" }, none, r)).toBe(true);
  expect(mayViewDept({ id: 13, role: "nurse" }, none, r)).toBe(false);
  expect(mayViewDept({ id: 13, role: "nurse" }, { ...none, acted: true }, r)).toBe(true);
  expect(mayViewDept({ id: 13, role: "nurse" }, { ...none, headsDepartment: true }, r)).toBe(true);
  expect(mayViewDept({ id: 13, role: "billing" }, { ...none, allRequests: true }, r)).toBe(true);
  expect(mayViewDept({ id: 50, role: "mrd" }, { ...none, maintenanceTeam: true }, r)).toBe(false);
  expect(mayViewDept({ id: 50, role: "mrd" }, { ...none, maintenanceTeam: true }, { ...r, status: "maintenance_check", currentApprover: null })).toBe(true);
  // Second review: any member of the team opens a replacement another member checked; never a new item.
  expect(mayViewDept({ id: 50, role: "mrd" }, { ...none, maintenanceTeam: true }, { ...r, kind: "replacement" })).toBe(true);
  expect(mayViewDept({ id: 50, role: "mrd" }, { ...none, maintenanceTeam: true }, { ...r, kind: "new_item" })).toBe(false);
  expect(mayViewDept({ id: 50, role: "mrd" }, none, { ...r, kind: "replacement" })).toBe(false);
});

/* ── The actions, read from their source ─────────────────────────────────── */

const ACTIONS_FILE = "src/app/actions/department-requests.ts";
const ACTION_NAMES = ["raiseDepartmentRequest", "resubmitDepartmentRequest", "withdrawDepartmentRequest", "checkDepartmentRequest", "decideDepartmentRequest"] as const;

/** Each exported function's body text, by name. */
function actionBodies(): Map<string, string> {
  const text = read(ACTIONS_FILE);
  const sf = ts.createSourceFile(ACTIONS_FILE, text, ts.ScriptTarget.Latest, true);
  const out = new Map<string, string>();
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name && (ts.getModifiers(st) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      out.set(st.name.text, st.body!.getText(sf));
    }
  }
  return out;
}

test("the five actions are the file's only exports and are listed in ACTION_ROLES", () => {
  const bodies = actionBodies();
  expect([...bodies.keys()].sort()).toEqual([...ACTION_NAMES].sort());
  for (const name of ACTION_NAMES) expect(name in ACTION_ROLES, name).toBe(true);
});

test("each action starts with its role check, naming itself, with exactly ACTION_ROLES' roles", () => {
  const bodies = actionBodies();
  for (const name of ACTION_NAMES) {
    const firstLine = bodies.get(name)!.replace(/^\{\s*/, "").split("\n")[0].replace(/\s+/g, " ");
    const m = /^const me = await authorize\(\[([^\]]*)\], "(\w+)"\);$/.exec(firstLine);
    expect(m, `${name}: first statement is authorize([...], "${name}")`).not.toBeNull();
    expect(m![2]).toBe(name);
    const roles = [...m![1].matchAll(/"([a-z_]+)"/g)].map((r) => r[1]).sort();
    expect(roles, `${name}: roles match ACTION_ROLES`).toEqual([...(ACTION_ROLES[name] as readonly string[])].sort());
  }
});

test("each action asks its own rule, locks the request, claims the one-time token and writes a step and an audit row", () => {
  const text = read(ACTIONS_FILE);
  const bodies = actionBodies();
  const rule: Record<(typeof ACTION_NAMES)[number], RegExp> = {
    raiseDepartmentRequest: /hodStanding\(/,
    resubmitDepartmentRequest: /mayResubmitDept\(me, r\)[\s\S]*hodStanding\(/,
    withdrawDepartmentRequest: /r\.raisedBy !== me\.id[\s\S]*withdrawDeptRefusal\(/,
    checkDepartmentRequest: /hasModule\(me, "maintenance"\)[\s\S]*mayCheck\(me, team, r\)/,
    decideDepartmentRequest: /mayDecideDept\(me, r\)/,
  };
  for (const name of ACTION_NAMES) {
    const body = bodies.get(name)!;
    expect(body, `${name}: its own rule`).toMatch(rule[name]);
    expect(body, `${name}: reads the form's token`).toContain(`submissionOf(fd, "${name}", me.id)`);
    expect(body, `${name}: claims the token in the transaction`).toContain("claimSubmission(tx, sent)");
    expect(body, `${name}: one transaction`).toContain("db.transaction(");
    expect(body, `${name}: a refusal or a replay is told so (sentOnce through refusing)`).toContain("refusing(");
    expect(body, `${name}: writes a step`).toMatch(/insert\(departmentRequestStep\)/);
    expect(body, `${name}: writes the audit row`).toMatch(/audit\(tx, me\.id, \{\s*entity: "department_request"/);
    // Everything but raising starts from the request, locked FOR UPDATE.
    if (name === "raiseDepartmentRequest") expect(body).toMatch(/insert\(departmentRequest\)/);
    else expect(body, `${name}: locks the request`).toContain("lockRequest(tx, requestId)");
    // The token is claimed before the first write.
    const claim = body.indexOf("claimSubmission(tx, sent)");
    const write = Math.min(...["tx.insert(", "tx\n          .insert(", ".update(departmentRequest)", "tx\n        .insert("].map((w) => body.indexOf(w)).filter((i) => i >= 0));
    expect(claim, `${name}: claims before writing`).toBeLessThan(write);
  }
  // The locks: the request, the department and the staff record, the asset.
  expect(text).toMatch(/async function lockRequest[\s\S]*?\.from\(departmentRequest\)[\s\S]*?\.for\("update"\)/);
  expect(text).toMatch(/async function lockDepartment[\s\S]*?\.for\("update"\)/);
  expect(text).toMatch(/async function lockOwnStaff[\s\S]*?\.for\("update"\)/);
  expect(text).toMatch(/async function checkReplacementAsset[\s\S]*?\.from\(asset\)[\s\S]*?\.for\("update"\)/);
  // Every transition's UPDATE is guarded on the state it read and must change one row.
  for (const name of ["resubmitDepartmentRequest", "withdrawDepartmentRequest", "checkDepartmentRequest", "decideDepartmentRequest"]) {
    expect(bodies.get(name)!, `${name}: one row changed`).toContain("done.rowCount !== 1");
  }
});

test("found repairable: the request closes, a breakdown ticket opens when none is open, and the asset is marked Needs repair", () => {
  const body = actionBodies().get("checkDepartmentRequest")!;
  const repair = body.slice(body.indexOf("// Repairable"));
  expect(repair, "the asset is locked").toMatch(/\.from\(asset\)\.where\(eq\(asset\.id, r\.assetId\)\)\.for\("update"\)/);
  expect(repair, "closed as rejected with the decision time").toMatch(/afterCheck\("repairable"[\s\S]*decidedAt: now/);
  expect(repair, "looks for an open breakdown ticket first").toMatch(
    /from\(maintenanceTicket\)[\s\S]*eq\(maintenanceTicket\.kind, "breakdown"\)[\s\S]*\["open", "in_progress", "on_hold"\]/
  );
  expect(repair, "opens one only when none is open").toMatch(/if \(!openTicket\) \{[\s\S]*insert\(maintenanceTicket\)/);
  expect(repair).toMatch(/kind: "breakdown",\s*status: "open",\s*priority: "normal",\s*problem: comment!/);
  expect(repair, "with its reported event").toMatch(/insert\(maintenanceEvent\)[\s\S]*action: "reported"/);
  expect(repair, "the condition change as Assets records it").toMatch(/insert\(assetConditionChange\)[\s\S]*toCondition: "needs_repair"[\s\S]*update\(asset\)\.set\(\{ condition: "needs_repair"/);
  expect(repair, "and its audit row").toMatch(/entity: "asset",[\s\S]*action: "condition_changed"/);
  expect(repair, "a disposed asset cannot be repaired").toContain('a.status === "disposed"');
  // The comment the ticket takes as its problem is at least 3 characters (maintenance_ticket_problem_check).
  expect(body).toContain('readComment(str(fd, "comment"), outcome === "repairable" ? "repairable" : null)');
});

test("approvals reuse the staff requests' walk and limit (nothing of requests.ts is copied or changed)", () => {
  const lib = read("src/lib/department-requests.ts");
  const text = read(ACTIONS_FILE);
  expect(lib).toContain('import { limitCovers, type NextStop } from "@/lib/requests"');
  expect(text).toMatch(/import \{ nextStop, routingNote, stopLabel, type NextStop \} from "@\/lib\/requests"/);
  expect(text).toContain("chainPeople(tx)");
  expect(lib).not.toMatch(/function nextStop|function limitCovers/);
});

/* ── Review fixes, 29 Nov 2026 ───────────────────────────────────────────── */

test("review fixes: a moved head no longer acts; stuck requests reach the administrator; lengths count characters as Postgres does", () => {
  const actions = read("src/app/actions/department-requests.ts");
  // A head or deputy moved to another department keeps the name but no longer raises or resubmits for it.
  expect(actions).toContain('if (!mine || mine.status !== "active" || mine.departmentId !== dept.id) throw new Refused(refusal);');
  // A request whose named approver left or lost the login is in the administrator's queue and count.
  const data = read("src/lib/department-request-data.ts");
  expect(data).toMatch(/const waitsOnAdmin = sql`\(\$\{departmentRequest\.currentApprover\} is null or not exists/);
  expect(data.match(/waitsOnAdmin, ne\(departmentRequest\.raisedBy/g) ?? []).toHaveLength(2);
  // One emoji is one character in Postgres: an item name of one emoji is refused by the form, not by the CHECK.
  const r = readDeptRequestInput({ kind: "new_item", assetId: null, itemName: "🩺", quantity: "1", amount: "100", justification: "A needed item for the ward", urgency: "routine" });
  expect(r.ok).toBe(false);
  expect(read("src/lib/department-requests.ts")).not.toMatch(/\b(itemName|justification|comment)\.length\b/);
  // The head and deputy foreign keys are checked at commit, so a restore (departments before staff) works.
  const sql = read("drizzle/0033_operations_modules.sql");
  expect(sql).toMatch(/"department_head_staff_id_staff_id_fk"[^;]*DEFERRABLE INITIALLY DEFERRED;/);
  expect(sql).toMatch(/"department_deputy_staff_id_staff_id_fk"[^;]*DEFERRABLE INITIALLY DEFERRED;/);
  // Assigning puts the name in front of the note: the two together stay within the note CHECK.
  expect(read("src/app/actions/maintenance.ts")).toContain("if (charLength(eventNote) > NOTE_MAX)");
});
