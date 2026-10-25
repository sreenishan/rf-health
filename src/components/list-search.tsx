import { Search, SearchX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { TextLink } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/field";
import { LIST_QUERY_MAX } from "@/lib/list-search";

/**
 * UI-37: the search bar over a list (Released Reports, the dispensing
 * worklist, Reported Studies): one look and one set of words on every screen
 * that has it. A plain GET form to the page's own address (`?q=`): no server
 * action, so Enter searches and no NoImplicitSubmit applies (the form scan
 * skips GET forms). The page filters the rows it has already read with
 * src/lib/list-search.ts; its figures still count the whole list.
 *
 * With a query the bar shows Clear Search and "N of M <things>". `tone`
 * matches the panel it heads: "warn" inside a warn-bordered queue.
 * A server component: no client directive, no script.
 *
 * Test hooks: the form's role is search and its name is `label`; the field is
 * a searchbox named `label`, `name="q"`; Clear Search is a link to `action`.
 */
export function ListSearch({
  action,
  label,
  placeholder,
  query,
  shown,
  total,
  noun,
  tone = "line",
}: {
  /** The page's own address, e.g. "/lab/reports". */
  action: string;
  /** The form's and the field's accessible name, e.g. "Search released reports". */
  label: string;
  placeholder: string;
  /** The query in force ("" when none), from listQuery(). */
  query: string;
  /** How many rows the query keeps, and how many the list holds. */
  shown: number;
  total: number;
  /** The row's name, singular and plural: ["report", "reports"]. */
  noun: readonly [string, string];
  tone?: "line" | "warn";
}) {
  return (
    <form
      method="get"
      action={action}
      role="search"
      aria-label={label}
      className={`flex flex-wrap items-center gap-x-[12px] gap-y-[10px] border-b bg-surface-3/60 px-gutter-sm py-[14px] sm:px-gutter ${
        tone === "warn" ? "border-warn-border" : "border-line"
      }`}
    >
      <span className="relative block min-w-0 flex-1 basis-[240px] sm:max-w-[420px]">
        <Search
          size={14}
          strokeWidth={2}
          aria-hidden
          className="pointer-events-none absolute left-[11px] top-1/2 -translate-y-1/2 text-ink-3"
        />
        <Input
          type="search"
          name="q"
          defaultValue={query}
          maxLength={LIST_QUERY_MAX}
          autoComplete="off"
          aria-label={label}
          placeholder={placeholder}
          className="pl-[32px]"
        />
      </span>
      <button type="submit" className={buttonVariants({ variant: "secondary" })}>
        Search
      </button>
      {query && (
        <>
          <TextLink href={action} className="text-body-sm">
            Clear Search
          </TextLink>
          <span className="text-label tnum text-ink-3 sm:ml-auto">
            {shown} of {total} {total === 1 ? noun[0] : noun[1]}
          </span>
        </>
      )}
    </form>
  );
}

/** What the list says when the query keeps no row: the query, what to search by, and Clear Search. */
export function ListSearchEmpty({
  action,
  title,
  message,
}: {
  /** The page's own address, as on ListSearch. */
  action: string;
  /** e.g. `No released report matches “${query}”`. */
  title: string;
  /** What the search reads, e.g. "Search by the patient's name or UHID." */
  message: string;
}) {
  return (
    <EmptyState
      variant="compact"
      icon={<SearchX strokeWidth={1.75} />}
      title={title}
      message={message}
      action={
        <TextLink href={action} className="text-body-sm">
          Clear Search
        </TextLink>
      }
    />
  );
}
