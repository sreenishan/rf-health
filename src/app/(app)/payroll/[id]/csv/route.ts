import { NextResponse, type NextRequest } from "next/server";
import { auditLog, db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { hasModule } from "@/lib/modules";
import { recordPageRefused } from "@/lib/security-log";
import { parseId } from "@/lib/ids";
import { payrollLinesOf, payrollMonthById } from "@/lib/payroll-data";
import { PAYROLL_STATUS_LABEL, csvRow, monthKey, registerMonthLabel, registerTotals } from "@/lib/payroll";

export const dynamic = "force-dynamic";

/** Never kept by a browser, a proxy or Next. */
const NO_STORE = { "Cache-Control": "no-store, private, max-age=0", Pragma: "no-cache", "X-Content-Type-Options": "nosniff" };

const HEADER = [
  "Employee No",
  "Name",
  "Department",
  "Designation",
  "Days in month",
  "Days not employed",
  "Leave without pay (days)",
  "Days payable",
  "Basic",
  "HRA",
  "Conveyance",
  "Other allowance",
  "Gross earned",
  "PF",
  "ESI",
  "Professional tax",
  "TDS",
  "Other deduction",
  "Fixed deductions",
  "Arrears and bonus",
  "Extra deductions",
  "Net pay",
  "Not recovered",
  "Line",
];

/**
 * The salary register of one month as CSV (hospital feedback step 5f),
 * written by hand (no dependency): a header row, one row per line in
 * register order (the earnings as paid for the days payable), then a totals
 * row. The administrator and a login holding Payroll only, checked here
 * again (a route handler is outside the app shell): signed out, the sign-in
 * page; anyone else, a refusal event and 403 with nothing read. Never
 * cached. Each export writes one audit row (who, which month; no amounts).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url), { headers: NO_STORE });
  if (!(await hasModule(user, "payroll"))) {
    await recordPageRefused(user.id, user.name, user.role, request.nextUrl.pathname);
    return new NextResponse("Not available.", { status: 403, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });
  }
  const id = parseId((await params).id);
  const m = id ? await payrollMonthById(id) : undefined;
  if (!m) return new NextResponse("Not found.", { status: 404, headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8" } });

  const lines = (await payrollLinesOf(m.id)).map((r) => r.line);
  const t = registerTotals(lines);
  const sum = (pick: (l: (typeof lines)[number]) => number) => lines.reduce((a, l) => a + pick(l), 0);
  const label = registerMonthLabel(m.month);

  const out = [
    csvRow([`Salary register, ${label} (${PAYROLL_STATUS_LABEL[m.status]})`]),
    csvRow(HEADER),
    ...lines.map((l) =>
      csvRow([
        l.employeeNo,
        l.staffName,
        l.departmentName,
        l.designation,
        l.daysInMonth,
        l.daysNotEmployed,
        l.lwpDays,
        l.daysPayable,
        l.earnedBasic,
        l.earnedHra,
        l.earnedConveyance,
        l.earnedOtherAllowance,
        l.grossEarned,
        l.pf,
        l.esi,
        l.professionalTax,
        l.tds,
        l.otherDeduction,
        l.deductionsTotal,
        l.additions,
        l.extraDeductions,
        l.netPay,
        l.unrecovered,
        l.structureId === null ? "Structure not set: not paid" : "Paid",
      ])
    ),
    csvRow([
      "Total",
      `${t.paid} paid, ${t.notSet} not set`,
      "",
      "",
      "",
      "",
      "",
      "",
      sum((l) => l.earnedBasic),
      sum((l) => l.earnedHra),
      sum((l) => l.earnedConveyance),
      sum((l) => l.earnedOtherAllowance),
      t.gross,
      sum((l) => l.pf),
      sum((l) => l.esi),
      sum((l) => l.professionalTax),
      sum((l) => l.tds),
      sum((l) => l.otherDeduction),
      sum((l) => l.deductionsTotal),
      t.additions,
      sum((l) => l.extraDeductions),
      t.net,
      t.unrecovered,
      "",
    ]),
  ];

  await db.insert(auditLog).values({
    at: new Date(),
    userId: user.id,
    entity: "payroll_month",
    entityId: m.id,
    patientId: null,
    action: "exported",
    summary: `Salary register for ${label} exported as CSV (${PAYROLL_STATUS_LABEL[m.status].toLowerCase()})`,
    changes: [],
    reason: null,
  });

  // A byte order mark, so a spreadsheet reads ₹ and names in UTF-8.
  return new NextResponse(`﻿${out.join("\r\n")}\r\n`, {
    headers: {
      ...NO_STORE,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="salary-register-${monthKey(m.month)}.csv"`,
    },
  });
}
