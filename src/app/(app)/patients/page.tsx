import Link from "next/link";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Search,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { and, asc, desc, eq, gte, ilike, isNotNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db, patient, encounter } from "@/lib/db";
import { CLOSED_VISIT_STATUSES } from "@/lib/visit-closure";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { EmptyState, PageHeader } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { Input } from "@/components/ui/field";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { cn, fmtDate } from "@/lib/utils";
import { PatientCell } from "@/components/patient-cell";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { BloodGroupChip } from "@/components/allergy-status";
import { QuickViewButton } from "@/components/patient-quick-view";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canSeeClinicalFlags } from "@/lib/access";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;
const DAY = 86_400_000;

/** Quick filters. Each is a plain, explainable rule over data already stored. */
const FILTERS = {
  all: { label: "All", hint: "Every registered patient" },
  recent: { label: "Recent", hint: "Registered in the last 30 days" },
  active: { label: "Active", hint: "Visited in the last 30 days" },
  visits: { label: "With Visits", hint: "At least one recorded visit" },
} as const;
type FilterKey = keyof typeof FILTERS;

/** The decorative icon on each filter's summary figure (the label and the note say it in words). */
const FILTER_ICON: Record<FilterKey, LucideIcon> = {
  all: Users,
  recent: UserPlus,
  active: Activity,
  visits: CalendarCheck,
};

const SORTS = {
  newest: "Newest first",
  name: "Name",
  registered: "Registered",
  visits: "Visits",
  last: "Last visit",
} as const;
type SortKey = keyof typeof SORTS;

type Params = { q?: string; filter?: string; sort?: string; dir?: string; page?: string };

/*
 * The register on a phone (D22: phones stop scrolling sideways). The card measures itself (@container): from
 * 660px the register is the table (it needs about 630px once Address and Blood step aside; the 1024 window with
 * the labelled rail kept open is a 679px card with a scrollbar); below, each patient
 * is a stacked record: the patient cell at full width, then Phone, Blood, Registered, Visits and Last Visit under
 * small captions (the cell's `data-label`, the column's own title, drawn by CSS). The column titles that sort
 * (Patient, Registered, Visits, Last Visit) stay above the list as one wrapping row of the same sort links, so
 * sorting works on a phone too. One <table>, one <tr> per patient at every width, with explicit roles so the
 * table semantics survive the display change. Class lists are written out in full for Tailwind's source scan.
 */
const REG_TABLE = "block @min-[660px]:table max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal";
const REG_HEAD = "block @min-[660px]:table-header-group";
const REG_HEAD_ROW = [
  "flex flex-wrap items-center gap-x-[20px] border-b border-line px-gutter-sm",
  "@min-[660px]:table-row @min-[660px]:border-0 @min-[660px]:px-0",
].join(" ");
/**
 * On a sorting column title: in the stacked layout, one link in the wrapping row (no cell box). `@max-[660px]`
 * is exactly the cards under 660px, where the register is not a table, so a table heading keeps its padding,
 * underline and floor.
 */
const REG_TH_STACK = "@max-[660px]:h-[36px] @max-[660px]:min-w-0 @max-[660px]:border-0 @max-[660px]:px-0 @max-[660px]:first:pl-0 @max-[660px]:last:pr-0";
const REG_BODY = "block @min-[660px]:table-row-group";
const REG_ROW = [
  "grid grid-cols-2 items-start gap-x-[16px] gap-y-[10px] px-gutter-sm py-[12px]",
  "@min-[480px]:grid-cols-3",
  "@min-[660px]:table-row @min-[660px]:p-0",
].join(" ");
const REG_CELL = [
  "block min-w-0 text-ink",
  "@min-[660px]:table-cell @min-[660px]:h-[48px] @min-[660px]:px-[12px] @min-[660px]:align-middle",
  "@min-[660px]:first:pl-gutter @min-[660px]:last:pr-gutter",
].join(" ");
const REG_LABELLED = [
  "before:mb-[2px] before:block before:text-micro before:font-semibold before:uppercase before:tracking-[0.06em] before:text-ink-3",
  "before:content-[attr(data-label)] @min-[660px]:before:content-none",
].join(" ");

/**
 * Step 1 of the walkthrough: the master patient index. Search, quick filters,
 * sorting and paging are all GET parameters resolved on the server, so the
 * register stays fast and shareable with no client state to go stale.
 */
export default async function PatientsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requirePageAccess();
  await ensureSeeded();
  // Registering is the front desk's job; other roles search the register only.
  const canRegister = canAccess(user.role, "/patients/new");
  // The blood group is a clinical flag: not shown to the billing desk (need-to-know stage 2,
  // owner 13 Nov 2026), in the table or on a stacked phone card.
  const showBlood = canSeeClinicalFlags(user.role);

  const sp = await searchParams;
  const query = (sp.q ?? "").trim();
  const filter: FilterKey = sp.filter && sp.filter in FILTERS ? (sp.filter as FilterKey) : "all";
  const sort: SortKey = sp.sort && sp.sort in SORTS ? (sp.sort as SortKey) : "newest";
  const dir: "asc" | "desc" = sp.dir === "asc" ? "asc" : sp.dir === "desc" ? "desc" : sort === "name" ? "asc" : "desc";

  const total = (await db.select({ n: sql<number>`count(*)::int` }).from(patient))[0].n;

  // Everything below runs in the database: search, filter counts, sort and
  // one page of rows. The browser never receives more than PAGE_SIZE patients.
  // A visit closed without a consultation (Entered in Error, Left Without Being
  // Seen) is not a visit seen: it is left out of Visits, Last Visit and the
  // filters, as on the record's Visit Summary.
  const v = db
    .select({
      patientId: encounter.patientId,
      n: sql<number>`count(*)::int`.as("n"),
      last: sql<Date>`max(${encounter.startedAt})`.as("last"),
    })
    .from(encounter)
    .where(notInArray(encounter.status, CLOSED_VISIT_STATUSES))
    .groupBy(encounter.patientId)
    .as("v");

  const like = `%${query.replace(/[%_\\]/g, "\\$&")}%`;
  const search = query ? or(ilike(patient.name, like), ilike(patient.uhid, like), ilike(patient.phone, like)) : undefined;
  const since = new Date(Date.now() - 30 * DAY);
  const FILTER_SQL: Record<FilterKey, SQL | undefined> = {
    all: undefined,
    recent: gte(patient.createdAt, since),
    active: gte(v.last, since),
    visits: isNotNull(v.n),
  };

  const countRow = (
    await db
      .select({
        all: sql<number>`count(*)::int`,
        recent: sql<number>`(count(*) filter (where ${FILTER_SQL.recent}))::int`,
        active: sql<number>`(count(*) filter (where ${FILTER_SQL.active}))::int`,
        visits: sql<number>`(count(*) filter (where ${FILTER_SQL.visits}))::int`,
      })
      .from(patient)
      .leftJoin(v, eq(v.patientId, patient.id))
      .where(search)
  )[0];
  const counts = countRow as Record<FilterKey, number>;
  const matchedCount = counts[filter];

  const orderKey: Record<SortKey, SQL> = {
    newest: sql`${patient.id}`,
    name: sql`lower(${patient.name})`,
    registered: sql`${patient.createdAt}`,
    visits: sql`coalesce(${v.n}, 0)`,
    last: sql`coalesce(${v.last}, 'epoch'::timestamptz)`,
  };
  const order = dir === "asc" ? asc(orderKey[sort]) : desc(orderKey[sort]);

  const pageCount = Math.max(1, Math.ceil(matchedCount / PAGE_SIZE));
  const page = Math.min(pageCount, Math.max(1, Number(sp.page) || 1));
  const pageRows = await db
    .select({ p: patient, n: v.n, last: v.last })
    .from(patient)
    .leftJoin(v, eq(v.patientId, patient.id))
    .where(and(search, FILTER_SQL[filter]))
    .orderBy(order, desc(patient.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const rows = pageRows.map((r) => r.p);
  const visits = new Map(
    pageRows.filter((r) => r.n != null).map((r) => [r.p.id, { n: r.n!, last: new Date(r.last!) }])
  );

  /** Build a register URL, keeping whatever is not overridden. */
  const href = (over: Partial<Params>) => {
    const next: Params = { q: query || undefined, filter, sort, dir, page: String(page), ...over };
    const u = new URLSearchParams();
    if (next.q) u.set("q", next.q);
    if (next.filter && next.filter !== "all") u.set("filter", next.filter);
    if (next.sort && next.sort !== "newest") u.set("sort", next.sort);
    if (next.sort && next.sort !== "newest" && next.dir) u.set("dir", next.dir);
    if (next.page && next.page !== "1") u.set("page", next.page);
    const s = u.toString();
    return s ? `/patients?${s}` : "/patients";
  };

  const sortHeader = (label: string, k: SortKey, className?: string, numeric?: boolean) => {
    const activeSort = sort === k;
    const nextDir = activeSort ? (dir === "asc" ? "desc" : "asc") : k === "name" ? "asc" : "desc";
    return (
      <TH
        role="columnheader"
        numeric={numeric}
        className={className}
        aria-sort={activeSort ? (dir === "asc" ? "ascending" : "descending") : undefined}
      >
        <Link
          href={href({ sort: k, dir: nextDir, page: "1" })}
          className={cn(
            "inline-flex items-center gap-[4px] rounded-chip hover:text-ink",
            activeSort && "text-ink"
          )}
        >
          {label}
          {activeSort &&
            (dir === "asc" ? (
              <ArrowUp size={12} strokeWidth={2.25} aria-hidden />
            ) : (
              <ArrowDown size={12} strokeWidth={2.25} aria-hidden />
            ))}
        </Link>
      </TH>
    );
  };

  const registerAction = canRegister ? (
    <Link href="/patients/new" className={buttonVariants({ size: "md" })}>
      <UserPlus size={14} strokeWidth={2} aria-hidden />
      Register Patient
    </Link>
  ) : undefined;

  const narrowed = query !== "" || filter !== "all";
  const first = matchedCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, matchedCount);

  return (
    <>
      <PageHeader
        title="Patients"
        subtitle="Master patient index. One UHID per person, for life."
        actions={registerAction}
      />

      {/* ── The register at a glance ─────────────────────────────────────
          One figure per quick filter, with the filter's own rule as its note.
          Without a search the counts are the whole register's; with one they
          would count the matches, so the summary steps aside and the result
          line under the toolbar says how many matched. The separators are the
          card's hairline showing through a 1px grid gap (the OPD Queue's
          summary). */}
      {query === "" && total > 0 && (
        <section aria-label="Register summary" className="@container mb-[20px]">
          <Card as="div">
            <ul className="grid grid-cols-2 gap-px bg-line @min-[640px]:grid-cols-4">
              {(Object.keys(FILTERS) as FilterKey[]).map((k) => {
                const Icon = FILTER_ICON[k];
                return (
                  <StatCell key={k} label={FILTERS[k].label} icon={<Icon strokeWidth={2} />}>
                    <FigureValue value={counts[k].toLocaleString("en-IN")} size="lg" className="mt-[6px]" />
                    <span className="mt-[2px] text-label text-ink-3">{FILTERS[k].hint}</span>
                  </StatCell>
                );
              })}
            </ul>
          </Card>
        </section>
      )}

      <Card aria-label="Patient register" className="@container">
        {/* ── Toolbar: search, quick filters, result count ───────────────── */}
        <div className="flex flex-col gap-[12px] border-b border-line px-gutter-sm py-[14px] sm:px-gutter xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 flex-col gap-[12px] md:flex-row md:items-center">
            <form method="get" role="search" className="w-full md:w-[340px]">
              {filter !== "all" && <input type="hidden" name="filter" value={filter} />}
              {sort !== "newest" && <input type="hidden" name="sort" value={sort} />}
              {sort !== "newest" && <input type="hidden" name="dir" value={dir} />}
              <label className="relative block">
                <span className="sr-only">Search the patient register</span>
                <Search
                  size={16}
                  strokeWidth={2}
                  aria-hidden
                  className="pointer-events-none absolute left-[12px] top-1/2 -translate-y-1/2 text-ink-3"
                />
                {/* The shared field: its 3:1 edge, one focus indicator (teal edge and halo). */}
                <Input
                  type="search"
                  name="q"
                  defaultValue={query}
                  placeholder="Search patient name, UHID or phone"
                  aria-label="Search the patient register"
                  autoComplete="off"
                  className="pl-[36px]"
                />
              </label>
            </form>

            {/* Plain links (GET): Back and a shared URL keep the filter. The
                rule behind each one is the note under its figure above. */}
            <SegmentedNav
              label="Filter patients"
              size="md"
              pendingIndicator
              items={(Object.keys(FILTERS) as FilterKey[]).map((k) => ({
                href: href({ filter: k, page: "1" }),
                label: FILTERS[k].label,
                current: filter === k,
              }))}
            />
          </div>

          <div className="flex min-h-[32px] flex-wrap items-center gap-x-[10px] gap-y-[4px] text-label text-ink-3">
            {narrowed ? (
              <>
                <span>
                  <span className="font-semibold text-ink tnum">{matchedCount}</span> of{" "}
                  <span className="tnum">{total}</span> patients
                  {query && (
                    <>
                      {" "}
                      matching <span className="font-medium text-ink">&ldquo;{query}&rdquo;</span>
                    </>
                  )}
                </span>
                {/* D-50 (UI-49): Title Case, and one Clear Filters at a time: when
                    nothing matches, the empty state below carries it. */}
                {rows.length > 0 && <ClearFiltersLink href="/patients" />}
              </>
            ) : (
              <span>
                <span className="font-semibold text-ink tnum">{total}</span> patients registered
              </span>
            )}
          </div>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={<Users strokeWidth={1.5} />}
            title={narrowed ? "No patients found" : "No patients registered yet"}
            message={
              narrowed
                ? query
                  ? `Nothing in the register matches “${query}”${filter !== "all" ? ` under ${FILTERS[filter].label}` : ""}. Check the spelling, try the last four digits of the mobile number, or register the patient if this is their first visit.`
                  : "Try adjusting your search or filters."
                : "Every visit starts here. Register the patient once and their UHID follows them through OPD, admission and billing."
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-[8px]">
                {narrowed && (
                  <Link href="/patients" className={buttonVariants({ variant: "secondary" })}>
                    Clear Filters
                  </Link>
                )}
                {/* Secondary: the page header's Register Patient is the one
                    primary for that action (D-50, UI-49). */}
                {canRegister && (
                  <Link href="/patients/new" className={buttonVariants({ variant: "secondary" })}>
                    <UserPlus size={14} strokeWidth={2} aria-hidden />
                    Register Patient
                  </Link>
                )}
              </div>
            }
          />
        ) : (
          <>
            {/* One identity cell per patient (UI-06): the name, then UHID and
                age / sex on one quiet line, so the register needs no separate
                Age / Sex column. The card measures itself (@container), so
                every column fits the card, with the menu rail open or not:
                the short columns take their content's width; under 1040px the
                address moves into the identity cell's quiet line (truncated,
                the whole address in its tooltip) instead of its own column;
                under 760px Blood steps aside too (it is on the record and the
                quick view). Phones keep the usual sideways scroll. */}
            <Table role="table" className={REG_TABLE}>
              <THead role="rowgroup" className={REG_HEAD}>
                <tr role="row" className={REG_HEAD_ROW}>
                  {sortHeader("Patient", "name", cn("min-w-[200px] @min-[1040px]:min-w-[240px]", REG_TH_STACK))}
                  <TH role="columnheader" className="hidden @min-[660px]:table-cell">
                    Phone
                  </TH>
                  {showBlood && (
                    <TH role="columnheader" className="hidden @min-[760px]:table-cell">
                      Blood
                    </TH>
                  )}
                  {/* Two people in this register share a name; the locality is
                      what tells a clerk which one is at the counter. */}
                  <TH role="columnheader" className="hidden @min-[1040px]:table-cell">
                    Address
                  </TH>
                  {sortHeader("Registered", "registered", REG_TH_STACK)}
                  {sortHeader("Visits", "visits", REG_TH_STACK)}
                  {sortHeader("Last Visit", "last", REG_TH_STACK)}
                </tr>
              </THead>
              <TBody role="rowgroup" className={REG_BODY}>
                {rows.map((p) => {
                  const v = visits.get(p.id);
                  return (
                    // `relative` + the stretched name link makes the whole row a
                    // target without shipping a client component; the quick
                    // view button sits above it and opens the drawer instead.
                    <TR key={p.id} role="row" clickable className={cn("relative", REG_ROW)}>
                      <td role="cell" className={cn(REG_CELL, "col-span-2 @min-[480px]:col-span-3 @min-[660px]:py-[8px]")}>
                        <PatientCell
                          name={p.name}
                          href={`/patients/${p.id}`}
                          uhid={p.uhid}
                          age={p.age}
                          sex={p.sex}
                          meta={
                            p.address ? (
                              <span title={p.address} className="inline-block max-w-[180px] truncate align-bottom">
                                {p.address}
                              </span>
                            ) : undefined
                          }
                          metaClassName="@min-[1040px]:hidden"
                          stretch
                          trailing={<QuickViewButton patientId={p.id} name={p.name} />}
                        />
                      </td>
                      <td role="cell" data-label="Phone" className={cn(REG_CELL, REG_LABELLED, "whitespace-nowrap tnum text-ink-2")}>
                        {p.phone}
                      </td>
                      {/* A stacked record has room for Blood; the table shows it from 760px. */}
                      {showBlood && (
                        <td
                          role="cell"
                          data-label="Blood"
                          className={cn(REG_CELL, REG_LABELLED, "@min-[660px]:hidden @min-[760px]:table-cell")}
                        >
                          {p.bloodGroup ? <BloodGroupChip group={p.bloodGroup} /> : <span className="text-ink-3">–</span>}
                        </td>
                      )}
                      <td role="cell" className={cn(REG_CELL, "hidden text-label text-ink-3 @min-[660px]:hidden @min-[1040px]:table-cell")}>
                        <span className="block max-w-[240px] truncate 2xl:max-w-[360px]" title={p.address}>
                          {p.address}
                        </span>
                      </td>
                      <td
                        role="cell"
                        data-label="Registered"
                        className={cn(REG_CELL, REG_LABELLED, "whitespace-nowrap text-label tnum text-ink-2")}
                      >
                        {fmtDate(p.createdAt)}
                      </td>
                      <td role="cell" data-label="Visits" className={cn(REG_CELL, REG_LABELLED)}>
                        {v ? (
                          <span className="inline-flex items-center whitespace-nowrap rounded-chip border border-line bg-surface-3 px-[7px] py-[1px] text-label font-medium text-ink-2 tnum">
                            {v.n} {v.n === 1 ? "visit" : "visits"}
                          </span>
                        ) : (
                          <span className="text-label text-ink-3">None</span>
                        )}
                      </td>
                      <td
                        role="cell"
                        data-label="Last Visit"
                        className={cn(REG_CELL, REG_LABELLED, "whitespace-nowrap text-label tnum", v ? "text-ink-2" : "text-ink-3")}
                      >
                        {v ? fmtDate(v.last) : "No visits yet"}
                      </td>
                    </TR>
                  );
                })}
              </TBody>
            </Table>

            {/* ── Pagination ─────────────────────────────────────────────── */}
            <div className="flex flex-col gap-[12px] border-t border-line px-gutter-sm py-[12px] sm:flex-row sm:items-center sm:justify-between sm:px-gutter">
              <p className="text-label text-ink-3">
                Showing <span className="font-medium text-ink tnum">{first}</span>–
                <span className="font-medium text-ink tnum">{last}</span> of{" "}
                <span className="font-medium text-ink tnum">{matchedCount}</span>
                {sort !== "newest" && <> · sorted by {SORTS[sort].toLowerCase()}</>}
              </p>
              {pageCount > 1 && (
                <nav aria-label="Pagination" className="flex flex-wrap items-center gap-[4px]">
                  <PageLink href={page > 1 ? href({ page: String(page - 1) }) : undefined} label="Previous page">
                    <ChevronLeft size={16} strokeWidth={2} aria-hidden />
                  </PageLink>
                  {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                    <PageLink key={n} href={href({ page: String(n) })} current={n === page} label={`Page ${n}`}>
                      {n}
                    </PageLink>
                  ))}
                  <PageLink href={page < pageCount ? href({ page: String(page + 1) }) : undefined} label="Next page">
                    <ChevronRight size={16} strokeWidth={2} aria-hidden />
                  </PageLink>
                </nav>
              )}
            </div>
          </>
        )}
      </Card>
    </>
  );
}

/** One page button: 32px (40px on touch), the control radius; the current page in the accent, never by colour alone (aria-current). */
function PageLink({
  href,
  current,
  label,
  children,
}: {
  href?: string;
  current?: boolean;
  label: string;
  children: React.ReactNode;
}) {
  const cls =
    "flex h-[32px] min-w-[32px] items-center justify-center rounded-control px-[8px] text-label tnum pointer-coarse:h-[40px] pointer-coarse:min-w-[40px]";
  if (!href) {
    return (
      <span aria-disabled="true" aria-label={label} className={cn(cls, "text-line-2")}>
        {children}
      </span>
    );
  }
  return (
    <Link
      href={href}
      aria-label={label}
      aria-current={current ? "page" : undefined}
      className={cn(
        cls,
        current
          ? "bg-accent font-semibold text-white shadow-control"
          : "border border-line bg-surface text-ink-2 shadow-card hover:border-line-2 hover:bg-surface-3 hover:text-ink active:bg-surface-2"
      )}
    >
      {children}
    </Link>
  );
}
