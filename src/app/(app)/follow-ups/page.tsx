import Link from "next/link";
import { CalendarCheck, CalendarPlus, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { asc, inArray } from "drizzle-orm";
import { consultant, db, patient } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canSeeFollowUpPhones } from "@/lib/access";
import { canAct } from "@/lib/action-roles";
import {
  FOLLOW_UP_VIEWS,
  countFollowUps,
  followUpBookHref,
  followUpFlags,
  followUpWindows,
  listFollowUps,
  parseDay,
  type FollowUpFilters,
  type FollowUpView,
} from "@/lib/follow-up";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { Input, Select } from "@/components/ui/field";
import { FilterChips } from "@/components/ui/filter-chips";
import { EmptyState, PageHeader } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { isoDate, withParams } from "../appointments/_lib/scheduling";
import { FollowUpBadges } from "./_lib/follow-up-ui";
import { HeldName } from "@/components/nowrap-units";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

/*
 * The worklist's one responsive structure, as class lists (written out in full so Tailwind's source scan finds
 * every class). It is always a single <table> with one <tr> per follow-up, so tests and screen readers find the
 * same rows at every width; explicit roles keep the table semantics when CSS changes the display. The card
 * measures itself (`@container`), so the layout follows the menu rail as well as the window:
 *
 *  - from 1040px: the table, Book and Cancel side by side;
 *  - 660 to 1039px (a 768 tablet, a 1024 or 1280 laptop, the 1024 window with the rail kept open): the same
 *    table, with Book and Cancel stacked in the Action cell, the instructions narrower, the consultant and the
 *    booking line free to wrap, and, under 860px, cells on 8px sides (as STACK_660), so every column fits;
 *  - under 660px (phone): each follow-up is a stacked row, the patient first, the facts under their captions,
 *    then the actions. Nothing scrolls sideways and no action ever leaves the card.
 *
 * Five columns (Batch 8, D8 remainder): the UHID under the patient's name ("Patient / UHID") and the status under
 * the due day ("Due / Status"). The hotfix measured about 729px on 8px sides with seven columns; folded, the table
 * needs about 560px with long names, so a 660px card keeps well over 12px spare.
 */
const FU_TABLE = "block @min-[660px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal";
const FU_HEAD = "hidden @min-[660px]:table-header-group @min-[660px]:[&_th]:px-[8px] @min-[860px]:[&_th]:px-[12px]";
const FU_BODY = "block @min-[660px]:table-row-group";
const FU_ROW = [
  "grid grid-flow-row-dense grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[14px]",
  "@min-[600px]:grid-cols-3 @min-[600px]:px-gutter",
  "@min-[660px]:table-row @min-[660px]:p-0",
].join(" ");
const FU_CELL = [
  "block min-w-0",
  "@min-[660px]:table-cell @min-[660px]:px-[8px] @min-[660px]:py-[12px] @min-[660px]:align-top @min-[860px]:px-[12px]",
  "@min-[660px]:first:pl-gutter @min-[660px]:last:pr-gutter",
].join(" ");
/** A small caption above a fact in the stacked rows (from the cell's `data-label`); the column header says it in the table. */
const FU_LABELLED = [
  "before:mb-[2px] before:block before:text-micro before:font-semibold before:uppercase before:tracking-[0.06em] before:text-ink-3",
  "before:content-[attr(data-label)] @min-[660px]:before:content-none",
].join(" ");

/**
 * The follow-up worklist. The first three tabs are the follow-ups still to be
 * booked, split by due day: Overdue (before today), Due this week (today and
 * the six days after), Upcoming (later). Booked holds the ones an appointment
 * now carries; All is everything, attended and cancelled included. Consultant,
 * due-date range and a patient search narrow every tab, and the tab counts
 * follow the filters. The same conditions feed the dashboard counts
 * (`getFollowUpCounts` in @/lib/follow-up).
 *
 * The front desk calls patients to book their reviews, so it (and the
 * administrator) sees each patient's mobile number under the name (UI-36);
 * no other role is shown it (owner decision D-10, FOLLOW_UP_PHONE_ROLES).
 */
export default async function FollowUpsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; consultantId?: string; from?: string; to?: string; q?: string; page?: string }>;
}) {
  const user = await requirePageAccess();
  await ensureSeeded();
  const sp = await searchParams;
  const now = new Date();
  const { today } = followUpWindows(now);

  const consultantId = parseId(sp.consultantId) ?? undefined;
  const from = parseDay(sp.from);
  const to = parseDay(sp.to);
  const q = (sp.q ?? "").trim().slice(0, 80);
  const filters: FollowUpFilters = { consultantId, from, to, q: q || undefined };
  const filtered = !!(consultantId || from || to || q);

  const counts = await countFollowUps(now, filters);
  const countOf: Record<FollowUpView, number> = {
    overdue: counts.overdue,
    week: counts.week,
    upcoming: counts.upcoming,
    booked: counts.booked,
    all: counts.all,
  };
  // Overdue first when there is anything overdue; otherwise this week's.
  const view: FollowUpView =
    sp.view && Object.hasOwn(FOLLOW_UP_VIEWS, sp.view) ? (sp.view as FollowUpView) : counts.overdue > 0 ? "overdue" : "week";

  const total = countOf[view];
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const rows = await listFollowUps({ view, filters, now, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  // Read only for a role shown them, so no other role's page ever carries them.
  const ids = [...new Set(rows.map((f) => f.patientId))];
  const phones = new Map(
    canSeeFollowUpPhones(user.role) && ids.length > 0
      ? (await db.select({ id: patient.id, phone: patient.phone }).from(patient).where(inArray(patient.id, ids))).map(
          (p) => [p.id, p.phone] as const
        )
      : []
  );
  const doctors = await db.select({ id: consultant.id, name: consultant.name }).from(consultant).orderBy(asc(consultant.name));

  const canBook = canAct(user.role, "bookAppointment") && canAccess(user.role, "/appointments/new");
  const canCancel = canAct(user.role, "cancelFollowUp");

  const keep = {
    consultantId,
    from: from ? isoDate(from) : undefined,
    to: to ? isoDate(to) : undefined,
    q: q || undefined,
  };
  const href = (over: { view?: FollowUpView; page?: number }) =>
    withParams("/follow-ups", {
      view: over.view ?? view,
      ...keep,
      page: (over.page ?? 1) > 1 ? over.page : undefined,
    });

  const dueLabel = (d: Date) => {
    const days = Math.round((d.getTime() - today.getTime()) / 86_400_000);
    if (days === 0) return "today";
    if (days === 1) return "tomorrow";
    if (days > 0) return `in ${days} days`;
    return days === -1 ? "1 day ago" : `${-days} days ago`;
  };

  // D-50 (UI-49): buttons in Title Case; one Clear Filters at a time (the empty
  // state's when nothing matches, the filter row's while there are rows).
  const emptyAction = filtered ? (
    <Link href={withParams("/follow-ups", { view })} className={buttonVariants({ variant: "secondary" })}>
      Clear Filters
    </Link>
  ) : view !== "all" ? (
    <Link href={href({ view: "all" })} className={buttonVariants({ variant: "secondary" })}>
      Show All Follow-ups
    </Link>
  ) : canAccess(user.role, "/doctor") ? (
    <Link href="/doctor" className={buttonVariants({ variant: "secondary" })}>
      Open OPD Queue
    </Link>
  ) : canAccess(user.role, "/appointments") ? (
    <Link href="/appointments" className={buttonVariants({ variant: "secondary" })}>
      Open Appointments
    </Link>
  ) : undefined;

  const emptyMessage = filtered
    ? "Nothing in this tab matches these filters. Clear them to see every follow-up."
    : view === "overdue"
      ? "Every follow-up past its due day has been booked or closed."
      : view === "week"
        ? "No follow-up still to be booked falls due in the next seven days."
        : view === "upcoming"
          ? "No follow-up still to be booked falls due after this week."
          : view === "booked"
            ? "No follow-up is waiting on a booked appointment right now."
            : "Follow-ups appear here when a consultant records one at the end of a consultation.";

  return (
    <>
      <PageHeader
        title="Follow-ups"
        subtitle={`${counts.overdue} overdue · ${counts.dueToday} due today · ${counts.week} due this week${filtered ? " (filtered)" : ""}`}
      />

      <Card aria-label="Follow-up list" className="@container">
        {/* The tabs: the shared filter chips (plain GET links, so Back and a
            shared URL keep the tab), each with its count; Overdue's count is
            drawn in the warn tone while anything is overdue. */}
        <div className="border-b border-line px-gutter-sm py-[12px] sm:px-gutter">
          <FilterChips
            label="Follow-up tabs"
            pendingIndicator
            items={(Object.keys(FOLLOW_UP_VIEWS) as FollowUpView[]).map((k) => ({
              href: href({ view: k }),
              label: FOLLOW_UP_VIEWS[k],
              current: view === k,
              count: countOf[k],
              attention: k === "overdue",
            }))}
          />
        </div>

        <form
          method="get"
          className="grid grid-cols-12 items-end gap-[12px] border-b border-line bg-surface-3/60 px-gutter-sm py-[14px] sm:px-gutter"
        >
          <input type="hidden" name="view" value={view} />
          <label className="col-span-12 md:col-span-6 xl:col-span-3">
            <span className="mb-[6px] block text-label font-medium text-ink-2">Patient</span>
            <span className="relative block">
              <Search
                size={13}
                strokeWidth={2}
                aria-hidden
                className="pointer-events-none absolute left-[10px] top-1/2 -translate-y-1/2 text-ink-3"
              />
              <Input name="q" defaultValue={q} placeholder="Name, UHID or mobile" className="pl-[30px]" />
            </span>
          </label>
          <label className="col-span-12 md:col-span-6 xl:col-span-3">
            <span className="mb-[6px] block text-label font-medium text-ink-2">Consultant</span>
            <Select name="consultantId" defaultValue={consultantId ? String(consultantId) : ""}>
              <option value="">All consultants</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="col-span-6 md:col-span-3 xl:col-span-2">
            <span className="mb-[6px] block text-label font-medium text-ink-2">Due from</span>
            <Input type="date" name="from" defaultValue={keep.from ?? ""} className="tnum" />
          </label>
          <label className="col-span-6 md:col-span-3 xl:col-span-2">
            <span className="mb-[6px] block text-label font-medium text-ink-2">Due to</span>
            <Input type="date" name="to" defaultValue={keep.to ?? ""} className="tnum" />
          </label>
          <div className="col-span-12 flex flex-wrap items-center gap-[12px] md:col-span-6 xl:col-span-2">
            <button type="submit" className={buttonVariants({ variant: "secondary" })}>
              Apply
            </button>
            {filtered && rows.length > 0 && <ClearFiltersLink href={withParams("/follow-ups", { view })} />}
          </div>
        </form>

        {rows.length === 0 ? (
          <EmptyState
            icon={<CalendarCheck strokeWidth={1.5} />}
            title={view === "all" && !filtered ? "No follow-ups recorded yet" : `Nothing in ${FOLLOW_UP_VIEWS[view]}`}
            message={emptyMessage}
            action={emptyAction}
          />
        ) : (
          <Table role="table" className={FU_TABLE}>
            <THead role="rowgroup" className={FU_HEAD}>
              <tr role="row">
                <TH role="columnheader" className="whitespace-normal">
                  <span className="whitespace-nowrap">Patient /</span> UHID
                </TH>
                <TH role="columnheader">Consultant</TH>
                <TH role="columnheader" className="whitespace-normal">
                  <span className="whitespace-nowrap">Due /</span> Status
                </TH>
                <TH role="columnheader">Instructions</TH>
                <TH role="columnheader" className="text-right">
                  Action
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={FU_BODY}>
              {rows.map((f) => {
                const flags = followUpFlags(f, now);
                return (
                  <TR key={f.id} role="row" className={FU_ROW}>
                    <td role="cell" className={cn(FU_CELL, "col-span-2")}>
                      <Link
                        href={`/patients/${f.patientId}`}
                        className="font-semibold text-ink underline-offset-2 hover:text-accent hover:underline"
                      >
                        {f.patientName}
                      </Link>
                      <span className="mt-[2px] block whitespace-nowrap font-mono text-caption tnum text-ink-3">{f.uhid}</span>
                      {phones.get(f.patientId) && (
                        <a
                          href={`tel:${phones.get(f.patientId)}`}
                          data-follow-up-phone
                          aria-label={`Call ${f.patientName}, ${phones.get(f.patientId)}`}
                          className="mt-[2px] block w-fit text-label tnum text-ink-2 underline-offset-2 hover:text-accent hover:underline"
                        >
                          {phones.get(f.patientId)}
                        </a>
                      )}
                    </td>
                    <td
                      role="cell"
                      data-label="Consultant"
                      className={cn(FU_CELL, FU_LABELLED, "text-ink-2 @min-[1040px]:whitespace-nowrap")}
                    >
                      <HeldName name={f.consultantName} />
                    </td>
                    <td role="cell" data-label="Due / Status" className={cn(FU_CELL, FU_LABELLED)}>
                      <Link
                        href={`/follow-ups/${f.id}`}
                        className="whitespace-nowrap font-medium tnum text-ink underline-offset-2 hover:text-accent hover:underline"
                      >
                        {fmtDate(f.dueOn)}
                      </Link>
                      <span
                        className={cn("mt-[2px] block text-caption", flags.overdue ? "font-medium text-warn" : "text-ink-3")}
                      >
                        {flags.needsBooking ? (
                          dueLabel(f.dueOn)
                        ) : f.status === "booked" && f.appointmentSlotAt ? (
                          <>
                            booked <span className="whitespace-nowrap">{fmtDate(f.appointmentSlotAt)}</span>
                          </>
                        ) : (
                          dueLabel(f.dueOn)
                        )}
                      </span>
                      {/* The status under the due day (they had a column each). */}
                      <span className="mt-[6px] block">
                        <FollowUpBadges f={f} now={now} />
                      </span>
                    </td>
                    <td
                      role="cell"
                      data-label="Instructions"
                      className={cn(FU_CELL, FU_LABELLED, "col-span-2 text-body-sm text-ink-2")}
                    >
                      {/* The width cap sits on the text, not the cell: max-width on a table cell is not reliable.
                          The whole instruction is the clamp's tooltip (and on the follow-up's own page). */}
                      <span
                        className="line-clamp-2 whitespace-pre-line @min-[660px]:max-w-[220px] @min-[1040px]:max-w-[340px]"
                        title={f.instructions}
                      >
                        {f.instructions}
                      </span>
                    </td>
                    <td
                      role="cell"
                      className={cn(
                        FU_CELL,
                        "col-span-2 @min-[600px]:col-span-1 @min-[600px]:self-end",
                        "@min-[660px]:py-[10px] @min-[660px]:whitespace-nowrap"
                      )}
                    >
                      {/* Side by side in the stacked rows and the wide table; one above the other in the
                          660 to 1039px table, so the Action column stays narrow enough to fit. */}
                      <span
                        className={cn(
                          "flex flex-wrap items-center gap-[8px] @min-[600px]:justify-end",
                          "@min-[660px]:flex-col @min-[660px]:flex-nowrap @min-[660px]:items-end",
                          "@min-[1040px]:flex-row @min-[1040px]:items-center"
                        )}
                      >
                        {flags.needsBooking && canBook && (
                          <Link
                            href={followUpBookHref(f, now)}
                            aria-label={`Book appointment for ${f.patientName}`}
                            className={buttonVariants({ size: "sm" })}
                          >
                            <CalendarPlus size={13} strokeWidth={2} aria-hidden />
                            Book
                          </Link>
                        )}
                        {flags.open && canCancel ? (
                          <Link
                            href={`/follow-ups/${f.id}#cancel-follow-up`}
                            aria-label={`Cancel follow-up for ${f.patientName}`}
                            className={buttonVariants({ variant: "secondary", size: "sm" })}
                          >
                            Cancel
                          </Link>
                        ) : (
                          !flags.needsBooking && (
                            <Link
                              href={`/follow-ups/${f.id}`}
                              aria-label={`Open follow-up for ${f.patientName}`}
                              className="inline-flex min-h-[30px] items-center rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:min-h-[40px]"
                            >
                              Open
                            </Link>
                          )
                        )}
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
              Page {page} of {pages} · {total} follow-ups
            </span>
            <span className="flex gap-[6px]">
              {page === 1 ? (
                <span aria-disabled="true" className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "opacity-40")}>
                  <ChevronLeft size={14} strokeWidth={2} aria-hidden />
                  Previous
                </span>
              ) : (
                <Link href={href({ page: page - 1 })} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  <ChevronLeft size={14} strokeWidth={2} aria-hidden />
                  Previous
                </Link>
              )}
              {page === pages ? (
                <span aria-disabled="true" className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "opacity-40")}>
                  Next
                  <ChevronRight size={14} strokeWidth={2} aria-hidden />
                </span>
              ) : (
                <Link href={href({ page: page + 1 })} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Next
                  <ChevronRight size={14} strokeWidth={2} aria-hidden />
                </Link>
              )}
            </span>
          </nav>
        )}
      </Card>
    </>
  );
}
