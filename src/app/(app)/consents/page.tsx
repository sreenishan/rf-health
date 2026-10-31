import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Ban, CheckCircle2, Clock3, FileSignature, History, Hourglass, Printer, RotateCcw, Search, XCircle } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { consentsDashboardKinds } from "@/lib/access";
import { canAct } from "@/lib/action-roles";
import { parseId } from "@/lib/ids";
import { cn, fmtDate } from "@/lib/utils";
import {
  DASHBOARD_KINDS,
  DASHBOARD_KIND_LABEL,
  DASHBOARD_PAGE_SIZE,
  DASHBOARD_STATUSES,
  DELIVERY_SCOPE_LABEL,
  DELIVERY_STATUS_LABEL,
  DELIVERY_STATUS_TONE,
  DOCTOR_FILTER_NOTE,
  PROCEDURE_STATUS_LABEL,
  PROCEDURE_STATUS_TONE,
  STATUS_KINDS,
  STATUS_LABEL,
  STATUS_TONE,
  VALUABLES_STATUS_LABEL,
  VALUABLES_STATUS_TONE,
  canReconsent,
  canRevoke,
  canRevokeProcedure,
  dashboardDayValue,
  dashboardHref,
  dashboardKindsShown,
  effectiveStatus,
  generalConsentNo,
  parseDashboardFilters,
  procedureConsentNo,
  procedureReplaceable,
  procedureShownStatus,
  reportDeliveryNo,
  surgeryOpenForConsent,
  valuablesNo,
  type ConsentStatus,

  type DashboardStatus,
  type DeliveryScope,
  type DeliveryStatus,
  type ValuablesStatus,
} from "@/lib/consents";
import { Badge, type Tone } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { Input, Label, Select } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { PatientCell } from "@/components/patient-cell";
import { PILLS_WRAP_NARROW, STACK_660, stackCell } from "@/components/ui/stacked-table";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { dashboardCounts, dashboardDoctors, dashboardPatient, dashboardRows, patientIdByUhid, type DashboardRow } from "./_lib/dashboard";

export const dynamic = "force-dynamic";

type SearchParams = { patient?: string; uhid?: string; doctor?: string; type?: string; status?: string; from?: string; to?: string; page?: string };

const TILE_ICON: Record<DashboardStatus, FigureCardItem["icon"]> = {
  pending: Hourglass,
  accepted: CheckCircle2,
  declined: XCircle,
  revoked: Ban,
  expired: Clock3,
};

/**
 * The filter bar: a 12-column grid (as the follow-up list's), so the filters sit in two even rows on a laptop
 * (patient, doctor, type; then status, the two days and the actions), in pairs on a tablet and one a row on a
 * phone, the two days side by side.
 */
const FILTER_BAR = "grid grid-cols-12 items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const TOTAL = "ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3";

/*
 * The list: a table from 660px of card (a 768 tablet, every laptop window, the 1024 window with the labelled
 * rail kept open), stacked records on a phone (STACK_660). Five columns, a secondary fact as a cell's second
 * line ("Record / Type", "Recorded / Status"), so it needs about 620px with long names and every action: at
 * least 12px under the narrowest card it is a table in (about 679px).
 */
const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) => stackCell(S, o, className);
const TOP = "@min-[660px]:py-[12px] @min-[660px]:align-top";
const ACTION_LINK =
  "inline-flex min-h-[30px] items-center gap-[4px] rounded-control px-[6px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:min-h-[40px]";

/** Its number, as each screen shows it. */
function recordNo(r: DashboardRow): string {
  switch (r.kind) {
    case "general":
      return generalConsentNo(r.id);
    case "procedure":
      return procedureConsentNo(r.id);
    case "valuables":
      return valuablesNo(r.id);
    case "report_delivery":
      return reportDeliveryNo(r.id);
  }
}

function viewPath(r: DashboardRow): string {
  switch (r.kind) {
    case "general":
      return `/consents/general/${r.id}`;
    case "procedure":
      return `/consents/procedure/${r.id}`;
    case "valuables":
      return `/valuables/${r.id}`;
    case "report_delivery":
      return `/report-delivery/${r.id}`;
  }
}

function printPath(r: DashboardRow): string {
  switch (r.kind) {
    case "general":
      return `/print/consent-general/${r.id}`;
    case "procedure":
      return `/print/consent-procedure/${r.id}`;
    case "valuables":
      return `/print/valuables-receipt/${r.id}`;
    case "report_delivery":
      return `/print/report-delivery/${r.id}`;
  }
}

/** The second line under the number: what it covers. */
function detailLine(r: DashboardRow): string | null {
  if (r.kind === "procedure") return r.detail;
  if (r.kind === "valuables") {
    const n = Number(r.detail ?? 0);
    return `${n} item${n === 1 ? "" : "s"}`;
  }
  if (r.kind === "report_delivery") return r.detail ? DELIVERY_SCOPE_LABEL[r.detail as DeliveryScope] : null;
  return null;
}

function consentRow(r: DashboardRow) {
  return { status: r.stored as ConsentStatus, validUntil: r.validUntil, consentVersion: r.consentVersion ?? "" };
}

/** The status pill, in each screen's own words. */
function StatusCell({ r, now }: { r: DashboardRow; now: Date }) {
  let label: string;
  let tone: Tone;
  if (r.kind === "general") {
    const s = effectiveStatus(consentRow(r), now);
    label = STATUS_LABEL[s];
    tone = STATUS_TONE[s];
  } else if (r.kind === "procedure") {
    const s = procedureShownStatus(
      { ...consentRow(r), procedureName: r.detail ?? undefined },
      { status: r.surgeryStatus ?? "", procedureName: r.surgeryProcedure ?? "" },
      now
    );
    label = PROCEDURE_STATUS_LABEL[s];
    tone = PROCEDURE_STATUS_TONE[s];
  } else if (r.kind === "valuables") {
    label = VALUABLES_STATUS_LABEL[r.stored as ValuablesStatus];
    tone = VALUABLES_STATUS_TONE[r.stored as ValuablesStatus];
  } else {
    label = DELIVERY_STATUS_LABEL[r.stored as DeliveryStatus];
    tone = DELIVERY_STATUS_TONE[r.stored as DeliveryStatus];
  }
  return (
    <span data-dashboard-status={r.bucket ?? r.stored} className="inline-flex">
      <Badge tone={tone} dot>
        {label}
      </Badge>
    </span>
  );
}

/** The row's actions: each one only for a role that may take it, and only while it applies. */
function rowActions(role: string, r: DashboardRow, now: Date) {
  const no = recordNo(r);
  const view = viewPath(r);
  const surgeryFacts = { status: r.surgeryStatus ?? "", procedureName: r.surgeryProcedure ?? "" };
  const acts: { key: string; href: string; label: string; aria: string; icon?: ReactNode; danger?: boolean }[] = [];
  if (canAccess(role, view)) {
    acts.push({ key: "view", href: view, label: "View", aria: `View ${no}` });
  }
  const print = printPath(r);
  if (canAccess(role, print)) {
    acts.push({ key: "print", href: print, label: "Print", aria: `Print ${no}`, icon: <Printer size={13} strokeWidth={2} aria-hidden /> });
  }
  if (canAccess(role, view)) {
    acts.push({ key: "history", href: `${view}#consent-history`, label: "History", aria: `History of ${no}`, icon: <History size={13} strokeWidth={2} aria-hidden /> });
  }
  let revokes = false;
  let reconsent: string | null = null;
  if (r.kind === "general") {
    revokes = canAct(role, "revokeGeneralConsent") && canRevoke(consentRow(r), now);
    if (canAct(role, "reconsentGeneral") && canReconsent(consentRow(r), now) && !r.hasSuccessor) reconsent = `${view}#reconsent`;
  } else if (r.kind === "procedure") {
    revokes = canAct(role, "revokeProcedureConsent") && canRevokeProcedure(consentRow(r), surgeryFacts, now);
    const newPath = `/patients/${r.patientId}/consents/procedure/new`;
    if (
      canAct(role, "createProcedureConsent") &&
      canAccess(role, newPath) &&
      surgeryOpenForConsent(surgeryFacts) &&
      !r.hasSuccessor &&
      procedureReplaceable({ ...consentRow(r), procedureName: r.detail ?? "" }, surgeryFacts, now)
    )
      reconsent = `${newPath}?surgery=${r.surgeryId}`;
  } else if (r.kind === "report_delivery") {
    revokes = canAct(role, "revokeReportDeliveryConsent") && r.stored === "active";
    const newPath = `/patients/${r.patientId}/report-delivery/new`;
    if (r.stored === "revoked" && !r.scopeTaken && canAct(role, "recordReportDeliveryConsent") && canAccess(role, newPath)) reconsent = newPath;
  }
  if (revokes && canAccess(role, view)) {
    acts.push({ key: "revoke", href: `${view}#revoke-consent`, label: "Revoke", aria: `Revoke ${no}`, icon: <Ban size={13} strokeWidth={2} aria-hidden />, danger: true });
  }
  if (reconsent) {
    acts.push({ key: "reconsent", href: reconsent, label: "Re-consent", aria: `Re-consent ${no}`, icon: <RotateCcw size={13} strokeWidth={2} aria-hidden /> });
  }
  return acts;
}

/**
 * The consents dashboard (Phase 8, B6): totals by status and one list of the
 * consents, valuables declarations and report delivery consents the role may
 * open, with view, print, history, revoke and re-consent per row.
 *
 *  - Opened by the front desk, doctors, nurses, medical records and the
 *    administrator (NAV_BY_ROLE); the administrator and medical records read
 *    only. Each kind is listed only to the roles that may open it
 *    (consentsDashboardKinds): never a procedure consent to the front desk.
 *  - Filters are a plain GET form: patient (an exact UHID, which the address
 *    then carries as the patient's id), doctor (DOCTOR_FILTER_NOTE), type,
 *    status, and the day recorded. The address carries ids, enums and days
 *    only, never a name. One hospital per installation (OD-1): no hospital
 *    filter.
 *  - The tiles count general and procedure consents with every filter but the
 *    status; the list with the status too, so a tile's count is the list's
 *    total under that status. Expired is computed in SQL (./_lib/dashboard).
 *  - 50 rows a page, newest first.
 *
 * Test hooks: the region "Consent totals" (FigureCard) with `[data-tile]`
 * links; `[data-dashboard-total]`; `tr[data-dashboard-row="<kind>:<id>"]`
 * with `[data-dashboard-status]`; each action's accessible name
 * ("View GC-000012", "Revoke GC-000012", ...).
 */
export default async function ConsentsDashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const me = await requirePageAccess();
  await ensureSeeded();
  const sp = await searchParams;
  const f = parseDashboardFilters(sp, parseId);

  // A UHID typed in the filter becomes the patient's id in the address.
  const typedUhid = (sp.uhid ?? "").trim();
  let unknownUhid: string | null = null;
  if (typedUhid) {
    const id = await patientIdByUhid(typedUhid);
    if (id) redirect(dashboardHref({ ...f, patientId: id }));
    unknownUhid = typedUhid.slice(0, 40);
  }

  const now = new Date();
  const visible = consentsDashboardKinds(me.role);
  const tileKinds = dashboardKindsShown(visible, { kind: f.kind, doctorId: f.doctorId }).filter((k) => STATUS_KINDS.includes(k));
  const [counts, list, doctors, chosen] = await Promise.all([
    dashboardCounts(visible, f, now),
    dashboardRows(visible, f, now, Number(sp.page) || 1),
    dashboardDoctors(),
    f.patientId ? dashboardPatient(f.patientId) : Promise.resolve(null),
  ]);
  const pages = Math.max(1, Math.ceil(list.total / DASHBOARD_PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const filtered = !!(f.patientId || f.doctorId || f.kind || f.status || f.from || f.to || unknownUhid);
  const statusIgnored = !!f.status && !!f.kind && !STATUS_KINDS.includes(f.kind);
  const tilesCover = tileKinds.map((k) => DASHBOARD_KIND_LABEL[k].toLowerCase() + "s").join(" and ");

  const figures: FigureCardItem[] = DASHBOARD_STATUSES.map((s) => ({
    label: STATUS_LABEL[s],
    value: counts[s],
    icon: TILE_ICON[s],
    tone: s === "expired" && counts[s] > 0 ? "warn" : "default",
    note:
      f.status === s ? (
        <span data-tile={s} aria-current="true">
          Listed below
        </span>
      ) : (
        <Link data-tile={s} href={dashboardHref({ ...f, status: s })} className="font-medium text-accent hover:underline">
          Show these
        </Link>
      ),
  }));

  return (
    <>
      <PageHeader
        title="Consents"
        subtitle="Consents, valuables declarations and report delivery preferences: status, filters and the record behind each"
      />

      {tileKinds.length > 0 && (
        <>
          <FigureCard label="Consent totals" figures={figures} />
          <p className="-mt-[12px] mb-[16px] text-caption text-ink-3">
            Totals cover {tilesCover}
            {filtered ? " matching the filters below (all statuses)" : ""}. Accepted never includes an expired consent.
          </p>
        </>
      )}

      <Panel bodyClassName="p-0" className="@container">
        <form method="get" className={FILTER_BAR} aria-label="Consent filters">
          <div className="col-span-12 md:col-span-6 xl:col-span-4">
            <Label htmlFor="consents-uhid">Patient UHID</Label>
            {chosen ? (
              <>
                <input type="hidden" name="patient" value={chosen.id} />
                <span data-dashboard-patient className="flex h-[36px] items-center gap-[6px] text-body-sm text-ink">
                  <span className="min-w-0 truncate font-medium">{chosen.name}</span>
                  <span className="whitespace-nowrap font-mono text-caption text-ink-3">{chosen.uhid}</span>
                  <Link
                    href={dashboardHref({ ...f, patientId: undefined })}
                    aria-label="Remove the patient filter"
                    className="ml-auto whitespace-nowrap text-label font-medium text-accent hover:underline"
                  >
                    Change
                  </Link>
                </span>
              </>
            ) : (
              <span className="relative block">
                <Search size={13} strokeWidth={2} aria-hidden className="pointer-events-none absolute left-[10px] top-1/2 -translate-y-1/2 text-ink-3" />
                <Input id="consents-uhid" name="uhid" defaultValue={unknownUhid ?? ""} placeholder="e.g. RFH/2026/00103" autoComplete="off" className="pl-[30px] font-mono" />
              </span>
            )}
          </div>
          <div className="col-span-12 md:col-span-6 xl:col-span-4">
            <Label htmlFor="consents-doctor">Doctor</Label>
            <Select id="consents-doctor" name="doctor" defaultValue={f.doctorId ? String(f.doctorId) : ""} title={DOCTOR_FILTER_NOTE}>
              <option value="">All doctors</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="col-span-12 md:col-span-6 xl:col-span-4">
            <Label htmlFor="consents-type">Type</Label>
            <Select id="consents-type" name="type" defaultValue={f.kind ?? ""}>
              <option value="">All types</option>
              {DASHBOARD_KINDS.filter((k) => visible.includes(k)).map((k) => (
                <option key={k} value={k}>
                  {DASHBOARD_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </div>
          <div className="col-span-12 md:col-span-6 xl:col-span-3">
            <Label htmlFor="consents-status">Status</Label>
            <Select id="consents-status" name="status" defaultValue={f.status ?? ""}>
              <option value="">All statuses</option>
              {DASHBOARD_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          </div>
          <div className="col-span-6 md:col-span-4 xl:col-span-3">
            <Label htmlFor="consents-from">Recorded from</Label>
            <Input id="consents-from" type="date" name="from" defaultValue={f.from ? dashboardDayValue(f.from) : ""} className="tnum" />
          </div>
          <div className="col-span-6 md:col-span-4 xl:col-span-3">
            <Label htmlFor="consents-to">Recorded to</Label>
            <Input id="consents-to" type="date" name="to" defaultValue={f.to ? dashboardDayValue(f.to) : ""} className="tnum" />
          </div>
          <div className="col-span-12 flex flex-wrap items-center gap-[12px] md:col-span-4 xl:col-span-3">
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Apply
          </button>
          {filtered && list.rows.length > 0 && <ClearFiltersLink href="/consents" className="inline-flex h-[36px] items-center" />}
          <span className={TOTAL}>
            <span data-dashboard-total className="font-semibold text-ink tnum">
              {list.total}
            </span>{" "}
            {list.total === 1 ? "record" : "records"}
          </span>
          </div>
          <p className="col-span-12 text-caption text-ink-3">Doctor: {DOCTOR_FILTER_NOTE}</p>
        </form>

        {unknownUhid && (
          <div className="border-b border-line px-gutter-sm py-[12px] sm:px-gutter">
            <Notice tone="warn" title="No patient has this UHID">
              Check the number on the patient&apos;s card and try again. The list below is not narrowed to a patient.
            </Notice>
          </div>
        )}
        {statusIgnored && (
          <div className="border-b border-line px-gutter-sm py-[12px] sm:px-gutter">
            <Notice tone="info" title="Status applies to general and procedure consents">
              {DASHBOARD_KIND_LABEL[f.kind!]} records have no consent status, so none is listed under it.
            </Notice>
          </div>
        )}

        {list.rows.length === 0 ? (
          <EmptyState
            icon={<FileSignature strokeWidth={1.75} />}
            title={filtered ? "Nothing matches these filters" : "No consents recorded yet"}
            message={
              filtered
                ? "Try another status, type or date range, or clear the filters to see every record."
                : "Consents appear here as soon as one is created from a patient's Consents & History tab."
            }
            action={
              filtered ? (
                <Link href="/consents" className={buttonVariants({ variant: "secondary" })}>
                  Clear Filters
                </Link>
              ) : undefined
            }
          />
        ) : (
          <Table role="table" className={cn(S.table, PILLS_WRAP_NARROW)} aria-label="Consents">
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader" className="whitespace-normal">
                  <span className="whitespace-nowrap">Record /</span> Type
                </TH>
                <TH role="columnheader" className="min-w-[140px]">
                  Patient
                </TH>
                <TH role="columnheader">Doctor</TH>
                <TH role="columnheader" className="whitespace-normal">
                  <span className="whitespace-nowrap">Recorded /</span> Status
                </TH>
                <TH role="columnheader" className="text-right">
                  Actions
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {list.rows.map((r) => {
                const acts = rowActions(me.role, r, now);
                const detail = detailLine(r);
                return (
                  <TR key={`${r.kind}:${r.id}`} role="row" data-dashboard-row={`${r.kind}:${r.id}`} className={cn(S.row, "align-top")}>
                    <td role="cell" data-label="Record / Type" className={cell(cn(TOP, "min-w-0"), { label: true })}>
                      <Link href={viewPath(r)} className="whitespace-nowrap font-mono text-body-sm font-semibold tnum text-ink underline-offset-2 hover:text-accent hover:underline">
                        {recordNo(r)}
                      </Link>
                      <span className="mt-[2px] block text-caption text-ink-3">{DASHBOARD_KIND_LABEL[r.kind]}</span>
                      {detail && <span className="mt-[2px] block text-caption text-ink-2 wrap-anywhere @min-[660px]:max-w-[200px]">{detail}</span>}
                    </td>
                    <td role="cell" data-label="Patient" className={cell(TOP, { label: true })}>
                      <PatientCell name={r.patientName} href={`/patients/${r.patientId}?tab=consents`} uhid={r.uhid} age={r.age} sex={r.sex} />
                    </td>
                    <td role="cell" data-label="Doctor" className={cell(cn(TOP, "text-body-sm text-ink-2"), { label: true })}>
                      {r.doctorName ?? <span className="text-ink-3">–</span>}
                    </td>
                    <td role="cell" data-label="Recorded / Status" className={cell(TOP, { label: true })}>
                      <span className="block whitespace-nowrap text-body-sm tnum text-ink-2">{fmtDate(r.createdAt)}</span>
                      <span className="mt-[6px] block">
                        <StatusCell r={r} now={now} />
                      </span>
                      {r.validUntil && (r.bucket === "accepted" || r.bucket === "expired") && r.kind === "general" && (
                        <span className="mt-[4px] block whitespace-nowrap text-caption tnum text-ink-3">
                          {r.bucket === "expired" ? "Expired" : "Valid until"} {fmtDate(r.validUntil)}
                        </span>
                      )}
                    </td>
                    <td role="cell" className={cell(cn(TOP, "@min-[660px]:py-[8px]"), { end: true, full: true })}>
                      <span className="flex flex-wrap items-center gap-[2px] @min-[660px]:justify-end @min-[660px]:max-w-[220px] @min-[660px]:ml-auto">
                        {acts.map((a) => (
                          <Link
                            key={a.key}
                            href={a.href}
                            aria-label={a.aria}
                            data-row-action={a.key}
                            className={cn(ACTION_LINK, a.danger && "text-critical hover:bg-critical-soft active:bg-critical-soft/70")}
                          >
                            {a.icon}
                            {a.label}
                          </Link>
                        ))}
                      </span>
                    </td>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}

        {pages > 1 && (
          <nav
            aria-label="Pagination"
            className="flex flex-wrap items-center justify-between gap-x-[16px] gap-y-[8px] border-t border-line px-gutter-sm py-[12px] text-label text-ink-3 sm:px-gutter"
          >
            <span className="tnum">
              Page {page} of {pages} · {list.total} records
            </span>
            <span className="flex gap-[8px]">
              {page === 1 ? (
                <span aria-disabled="true" className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "pointer-events-none opacity-50 shadow-none")}>
                  Newer
                </span>
              ) : (
                <Link href={dashboardHref(f, page - 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Newer
                </Link>
              )}
              {page === pages ? (
                <span aria-disabled="true" className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "pointer-events-none opacity-50 shadow-none")}>
                  Older
                </span>
              ) : (
                <Link href={dashboardHref(f, page + 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Older
                </Link>
              )}
            </span>
          </nav>
        )}
      </Panel>
    </>
  );
}


