import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, UserPlus, Users, X } from "lucide-react";
import { and, asc, desc, eq, gte, ilike, isNotNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db, patient, encounter } from "@/lib/db";
import { CLOSED_VISIT_STATUSES } from "@/lib/visit-closure";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { ageSex, cn, fmtDate } from "@/lib/utils";
import { QuickViewButton } from "@/components/patient-quick-view";
import { canAccess, requirePageAccess } from "@/lib/auth";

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

const SORTS = {
  newest: "Newest first",
  name: "Name",
  registered: "Registered",
  visits: "Visits",
  last: "Last visit",
} as const;
type SortKey = keyof typeof SORTS;

type Params = { q?: string; filter?: string; sort?: string; dir?: string; page?: string };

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
        numeric={numeric}
        className={className}
        aria-sort={activeSort ? (dir === "asc" ? "ascending" : "descending") : undefined}
      >
        <Link
          href={href({ sort: k, dir: nextDir, page: "1" })}
          className={cn(
            "inline-flex items-center gap-[4px] rounded-[4px] hover:text-ink",
            activeSort && "text-ink"
          )}
        >
          {label}
          {activeSort &&
            (dir === "asc" ? <ArrowUp size={12} strokeWidth={2.25} /> : <ArrowDown size={12} strokeWidth={2.25} />)}
        </Link>
      </TH>
    );
  };

  const registerAction = canRegister ? (
    <Link href="/patients/new" className={buttonVariants({ size: "lg" })}>
      <UserPlus size={16} strokeWidth={2} />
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

      <Panel bodyClassName="p-0">
        {/* ── Toolbar: search, quick filters, result count ───────────────── */}
        <div className="flex flex-col gap-[12px] border-b border-line px-[20px] py-[16px] xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-col gap-[12px] md:flex-row md:items-center">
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
                <input
                  type="search"
                  name="q"
                  defaultValue={query}
                  placeholder="Search patient name, UHID or phone"
                  aria-label="Search the patient register"
                  autoComplete="off"
                  className="h-[38px] w-full rounded-[8px] border border-line-2 bg-white pl-[38px] pr-[12px] text-[13.5px] text-ink placeholder:text-ink-3/80 hover:border-[#b7c2cf] focus:border-accent focus:inset-ring-1 focus:inset-ring-accent focus:outline-hidden focus:ring-[3px] focus:ring-accent/15"
                />
              </label>
            </form>

            <nav aria-label="Filter patients" className="-mx-[4px] overflow-x-auto px-[4px]">
              <ul className="inline-flex rounded-[8px] border border-line bg-surface-3 p-[3px]">
                {(Object.keys(FILTERS) as FilterKey[]).map((k) => {
                  const on = filter === k;
                  return (
                    <li key={k}>
                      <Link
                        href={href({ filter: k, page: "1" })}
                        aria-current={on ? "true" : undefined}
                        title={FILTERS[k].hint}
                        className={cn(
                          "flex h-[32px] items-center gap-[6px] whitespace-nowrap rounded-[6px] px-[12px] text-[13px]",
                          on
                            ? "bg-white font-semibold text-ink shadow-[0_1px_2px_rgb(15_29_43/0.08)] ring-1 ring-line"
                            : "text-ink-2 hover:text-ink"
                        )}
                      >
                        {FILTERS[k].label}
                        <span className={cn("tnum text-[12px]", on ? "text-accent" : "text-ink-3")}>
                          {counts[k]}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-[10px] text-[13px] text-ink-3">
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
                <Link
                  href="/patients"
                  className="inline-flex h-[28px] items-center gap-[4px] rounded-[6px] px-[8px] font-medium text-accent hover:bg-accent-soft"
                >
                  <X size={13} strokeWidth={2.25} />
                  Clear filters
                </Link>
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
                {canRegister && (
                  <Link href="/patients/new" className={buttonVariants()}>
                    <UserPlus size={15} strokeWidth={2} />
                    Register Patient
                  </Link>
                )}
              </div>
            }
          />
        ) : (
          <>
            <Table className="min-w-[980px]">
              <THead>
                <tr>
                  {sortHeader("Patient", "name", "min-w-[230px]")}
                  <TH className="w-[96px] whitespace-nowrap">Age / Sex</TH>
                  <TH className="w-[128px]">Phone</TH>
                  <TH className="w-[72px]">Blood</TH>
                  {/* Two people in this register share a name; the locality is
                      what tells a clerk which one is at the counter. */}
                  <TH>Address</TH>
                  {sortHeader("Registered", "registered", "w-[128px]")}
                  {sortHeader("Visits", "visits", "w-[96px]")}
                  {sortHeader("Last Visit", "last", "w-[128px]")}
                </tr>
              </THead>
              <TBody>
                {rows.map((p) => {
                  const v = visits.get(p.id);
                  return (
                    // `relative` + the stretched link makes the whole row a
                    // target without shipping a client component.
                    <TR key={p.id} clickable className="relative">
                      <TD className="py-[8px]">
                        <span className="flex items-center gap-[6px]">
                          <span className="min-w-0">
                            <Link
                              href={`/patients/${p.id}`}
                              className="block whitespace-nowrap font-semibold tracking-[-0.01em] text-ink after:absolute after:inset-0 hover:text-accent"
                            >
                              {p.name}
                            </Link>
                            <span className="mt-[2px] block font-mono text-[12px] text-ink-3 tnum">{p.uhid}</span>
                          </span>
                          {/* Above the stretched row link, so it opens the drawer instead. */}
                          <span className="relative z-[1]">
                            <QuickViewButton patientId={p.id} name={p.name} />
                          </span>
                        </span>
                      </TD>
                      <TD className="tnum text-ink-2">{ageSex(p.age, p.sex)}</TD>
                      <TD className="whitespace-nowrap tnum text-ink-2">{p.phone}</TD>
                      <TD>
                        {p.bloodGroup ? (
                          <span className="inline-flex min-w-[36px] justify-center rounded-[6px] border border-line bg-surface-3 px-[6px] py-[2px] text-[12px] font-semibold text-ink-2">
                            {p.bloodGroup}
                          </span>
                        ) : (
                          <span className="text-ink-3">–</span>
                        )}
                      </TD>
                      <TD className="text-[13px] text-ink-3">
                        <span className="block max-w-[240px] truncate 2xl:max-w-[360px]" title={p.address}>
                          {p.address}
                        </span>
                      </TD>
                      <TD className="whitespace-nowrap text-[13px] tnum text-ink-2">{fmtDate(p.createdAt)}</TD>
                      <TD>
                        {v ? (
                          <span className="inline-flex items-center gap-[6px] whitespace-nowrap rounded-[6px] border border-accent-border/70 bg-accent-soft px-[8px] py-[2px] text-[12px] font-medium text-accent tnum">
                            {v.n} {v.n === 1 ? "visit" : "visits"}
                          </span>
                        ) : (
                          <span className="text-[12.5px] text-ink-3">None</span>
                        )}
                      </TD>
                      <TD className={cn("whitespace-nowrap text-[13px] tnum", v ? "text-ink-2" : "text-ink-3")}>
                        {v ? fmtDate(v.last) : "No visits yet"}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>

            {/* ── Pagination ─────────────────────────────────────────────── */}
            <div className="flex flex-col gap-[12px] border-t border-line px-[20px] py-[14px] sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[13px] text-ink-3">
                Showing <span className="font-medium text-ink tnum">{first}</span>–
                <span className="font-medium text-ink tnum">{last}</span> of{" "}
                <span className="font-medium text-ink tnum">{matchedCount}</span>
                {sort !== "newest" && <> · sorted by {SORTS[sort].toLowerCase()}</>}
              </p>
              {pageCount > 1 && (
                <nav aria-label="Pagination" className="flex items-center gap-[4px]">
                  <PageLink href={page > 1 ? href({ page: String(page - 1) }) : undefined} label="Previous page">
                    <ChevronLeft size={16} strokeWidth={2} />
                  </PageLink>
                  {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                    <PageLink key={n} href={href({ page: String(n) })} current={n === page} label={`Page ${n}`}>
                      {n}
                    </PageLink>
                  ))}
                  <PageLink href={page < pageCount ? href({ page: String(page + 1) }) : undefined} label="Next page">
                    <ChevronRight size={16} strokeWidth={2} />
                  </PageLink>
                </nav>
              )}
            </div>
          </>
        )}
      </Panel>
    </>
  );
}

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
    "flex h-[34px] min-w-[34px] items-center justify-center rounded-[8px] px-[8px] text-[13px] tnum";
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
          ? "bg-accent font-semibold text-white"
          : "border border-line bg-white text-ink-2 hover:border-line-2 hover:text-ink"
      )}
    >
      {children}
    </Link>
  );
}
