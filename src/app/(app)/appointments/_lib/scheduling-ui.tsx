import Link from "next/link";
import { AlertTriangle, Search, UserPlus, UserRoundSearch, type LucideIcon } from "lucide-react";
import { FigureValue, type FigureTone } from "@/components/ui/stat";
import { TONE_SOFT } from "@/components/ui/tone";
import { asc, desc, ilike, or, sql } from "drizzle-orm";
import { db, patient, type Patient } from "@/lib/db";
import { APPOINTMENT_STATUS } from "@/lib/constants";
import { ageSex, cn, fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { EmptyState, Panel, Stat } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { PatientHeader } from "@/components/patient-header";
import { APPOINTMENT_TONE, withParams, type AppointmentStatus } from "./scheduling";

/**
 * The layer the scheduling screens share: the patient picker that the booking
 * form and the casualty intake open with, the notices, specialty chips and form
 * footer of the booking forms (/appointments/new, /patients/[id]/book-opd,
 * /appointments/[id]), and the casualty board's reading. Built from the shared
 * design-system pieces (`@/components/ui/*`); what is left here is this
 * module's own arrangement of them.
 */

/* ── Readings ─────────────────────────────────────────────────────────────── */

/** A reading's tone on the shared figure scale ("muted" is the scale's quiet ink). */
const READING_TONE = {
  default: "default",
  muted: "quiet",
  info: "info",
  ok: "ok",
  warn: "warn",
  critical: "critical",
} as const satisfies Record<string, FigureTone>;

/**
 * One reading in a stat strip: the shared Stat (its `.microlabel` caption) with
 * the number on the shared figure scale (FigureValue, 22/28). Its last caller is
 * the casualty board (/emergency), which moves onto StatValue / Stat directly in
 * Wave 3; until then this adapter keeps that screen's API and puts it on the one
 * figure scale. The scheduling screens use the shared pieces themselves.
 */
export function Figure({
  label,
  value,
  tone = "default",
  after,
}: {
  label: string;
  value: React.ReactNode;
  tone?: keyof typeof READING_TONE;
  after?: React.ReactNode;
}) {
  return (
    <Stat
      label={label}
      value={
        <span className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px]">
          <FigureValue value={value} size="md" tone={READING_TONE[tone]} />
          {after}
        </span>
      }
    />
  );
}

/** The hairline between groups of readings in a stat strip (with Figure, for /emergency until Wave 3). */
export function FigureRule() {
  return <span aria-hidden className="h-[32px] w-px shrink-0 self-center bg-line" />;
}

/** How much of the day is spoken for. Flat and square-ended, like the ward meter. */
export function FillMeter({
  filled,
  total,
  className,
}: {
  filled: number;
  total: number;
  className?: string;
}) {
  const pct = total === 0 ? 0 : (filled / total) * 100;
  return (
    <span
      role="img"
      aria-label={`${filled} of ${total} slots booked`}
      className={cn("flex h-1.5 w-24 shrink-0 overflow-hidden rounded-[1px] bg-line", className)}
    >
      <span className="block h-full bg-info" style={{ width: `${pct}%` }} />
    </span>
  );
}

/* ── Forms ────────────────────────────────────────────────────────────────── */

/**
 * Numbered step head. The scheduling screens title their steps with Panel's
 * string title and `note` instead; this stays only for the casualty intake
 * (/emergency/new), which moves to Panel `note` in Wave 3.
 */
export function StepTitle({ n, label, note }: { n: number; label: string; note?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="tnum flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold leading-none text-white">
        {n}
      </span>
      <span className="text-[12px] font-semibold tracking-[-0.005em] text-ink">{label}</span>
      {note && <span className="truncate text-[11px] text-ink-3">{note}</span>}
    </span>
  );
}

/** A booked slot's own status, in the same shape as every other badge. */
export function AppointmentBadge({ status }: { status: string }) {
  const key = status as AppointmentStatus;
  return (
    <Badge tone={APPOINTMENT_TONE[key] ?? "neutral"} dot>
      {APPOINTMENT_STATUS[key] ?? status}
    </Badge>
  );
}

/* ── Patient picker ───────────────────────────────────────────────────────── */

const RESULT_LIMIT = 8;

/**
 * Name, UHID or phone — the three things a caller actually gives the desk.
 * A blank search returns the most recent registrations instead of nothing, so
 * the clerk who just registered a walk-in finds them without typing.
 */
export async function searchPatients(q: string): Promise<Patient[]> {
  const term = q.trim();
  if (!term) {
    return await db.select().from(patient).orderBy(desc(patient.id)).limit(RESULT_LIMIT);
  }
  const wildcard = `%${term.replace(/[%_]/g, "")}%`;
  return await db
      .select()
      .from(patient)
      .where(
        or(
          ilike(sql`lower(${patient.name})`, wildcard.toLowerCase()),
          ilike(patient.uhid, wildcard),
          ilike(patient.phone, wildcard)
        )
      )
      .orderBy(asc(patient.name))
      .limit(RESULT_LIMIT);
}

/** In place of "Register Patient" for a role that cannot open it (CD-1; GAP-024 is the owner's). */
export const ASK_FRONT_DESK = "Ask the front desk to register the patient.";


/**
 * Step 1 on both scheduling forms. Once a patient is chosen the search
 * collapses to the standard identity strip, so the rest of the form is filled
 * in with the patient's allergies and blood group already on screen.
 *
 * "Register Patient" is on offer whenever the search is open, whatever it
 * finds (D-46 / UI-45), but only to a role that may open /patients/new
 * (`canRegister`: canAccess for the signed-in role, as every link to another
 * module's screen is checked): in the panel header beside the matches, or as
 * the empty state's action when nothing matches, so it shows once. Any other
 * role (a nurse at the casualty intake) is never offered it: a search that
 * finds nobody tells them to ask the front desk instead of sending them to No
 * access (CD-1). D-46's return to the form after registering needs the
 * registration form and its action to carry a return address; not built here.
 *
 * Titled "Patient" with the caller's `note` beside it (Panel `note`); the
 * search sits on a tinted band above the matches.
 */
export async function PatientPicker({
  path,
  carry,
  q,
  selected,
  note,
  canRegister,
}: {
  /** The step's place in the form (1 on both forms). Kept for the callers; the panels' order says it. */
  step: number;
  /** The form's own route — the search posts back to it as a GET. */
  path: string;
  /** Everything else already chosen, carried through search and selection. */
  carry: Record<string, string | number | undefined>;
  q: string;
  selected?: Patient;
  note?: string;
  /** The signed-in role may open /patients/new. */
  canRegister: boolean;
}) {
  if (selected) {
    return (
      <>
        <PatientHeader
          patient={selected}
          right={
            <Link
              href={withParams(path, { ...carry, q })}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              <UserRoundSearch size={13} strokeWidth={2} aria-hidden />
              Change patient
            </Link>
          }
        />
        <input type="hidden" name="patientId" value={selected.id} />
      </>
    );
  }

  const results = await searchPatients(q);
  // The basis beside the title. The callers' notes were written for the old
  // numbered head ("· for Dr ..."); the panel title sets its note apart
  // itself, so a leading separator is dropped.
  const basis = note?.replace(/^\s*·\s*/, "") || undefined;

  return (
    <Panel
      className="mb-[20px]"
      bodyClassName="p-0"
      title="Patient"
      note={basis}
      actions={
        <>
          <span className="text-label text-ink-3">
            {q ? `${results.length} matching “${q}”` : "Most recent registrations"}
          </span>
          {/* D-46: on offer while the search lists patients too (with no match it
              is the empty state's action below instead). */}
          {canRegister && results.length > 0 && (
            <Link href="/patients/new" className={buttonVariants({ variant: "outline", size: "sm" })}>
              <UserPlus size={13} strokeWidth={2} aria-hidden />
              Register Patient
            </Link>
          )}
        </>
      }
    >
      {/* GET, not client state: the search term becomes `?q=` and everything
          already chosen rides along in hidden fields, so a search never loses
          the slot the clerk came in from. */}
      <form
        method="get"
        action={path}
        className="flex items-center gap-[8px] border-b border-line bg-surface-3 px-gutter-sm py-[12px] sm:px-gutter"
      >
        {Object.entries(carry).map(([k, v]) =>
          v === undefined || String(v).trim() === "" ? null : (
            <input key={k} type="hidden" name={k} value={String(v)} />
          )
        )}
        <span className="relative min-w-0 flex-1">
          <Search
            size={15}
            strokeWidth={2}
            aria-hidden
            className="pointer-events-none absolute left-[11px] top-1/2 -translate-y-1/2 text-ink-3"
          />
          <Input
            name="q"
            defaultValue={q}
            aria-label="Search patients by name, UHID or phone"
            placeholder="Name, UHID or phone, e.g. Meenakshi Iyer, RFH/2026/00042, 98450…"
            className="pl-[34px]"
          />
        </span>
        <button type="submit" className={cn(buttonVariants({ variant: "secondary", size: "md" }), "shrink-0")}>
          Search
        </button>
      </form>

      {results.length === 0 ? (
        <EmptyState
          icon={<UserRoundSearch size={26} strokeWidth={1.5} />}
          title={`No patient matches “${q}”`}
          message={
            canRegister
              ? "Search by any part of the name, the UHID as printed on the file, or the phone number on record. If this is a first visit, register the patient and come straight back to this form."
              : "Search by any part of the name, the UHID as printed on the file, or the phone number on record."
          }
          action={
            canRegister ? (
              <Link href="/patients/new" className={buttonVariants({ size: "md" })}>
                <UserPlus size={14} strokeWidth={2} aria-hidden />
                Register Patient
              </Link>
            ) : (
              <p data-register-hint className="text-body font-medium text-ink-2">
                {ASK_FRONT_DESK}
              </p>
            )
          }
        />
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>Patient</TH>
              <TH className="w-[150px]">UHID</TH>
              <TH className="w-[96px]">Age / Sex</TH>
              <TH className="w-[132px]">Phone</TH>
              {/* When the file was opened: the least needed fact, left to wider screens. */}
              <TH className="w-[160px] max-md:hidden">Registered</TH>
            </tr>
          </THead>
          <TBody>
            {results.map((p) => (
              <TR key={p.id} clickable className="relative">
                <TD className="whitespace-nowrap">
                  {/* The name is the row's one link, stretched over the whole row. */}
                  <Link
                    href={withParams(path, { ...carry, q, patientId: p.id })}
                    className="font-semibold text-ink underline-offset-2 after:absolute after:inset-0 hover:text-accent hover:underline"
                  >
                    {p.name}
                  </Link>
                </TD>
                <TDCode>{p.uhid}</TDCode>
                <TD className="tnum text-ink-2">{ageSex(p.age, p.sex)}</TD>
                <TD className="tnum text-ink-2">{p.phone}</TD>
                <TD className="text-label text-ink-3 max-md:hidden">{fmtDate(p.createdAt)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Panel>
  );
}

/* ── Booking form pieces ──────────────────────────────────────────────────── */

/** The tones a booking screen's notice takes; its words always say it too. */
export type NoticeTone = "critical" | "warn" | "info" | "ok";

/**
 * A notice on a booking screen: a refusal that came back, a slot that is not
 * available, a visit already open today. The look of the shared inpatient
 * warning (InpatientNotice): the tone's soft ground and hairline, an icon in the
 * tone, a semibold first line in ink (a <p>, never a heading) and the detail in
 * secondary ink. `actions` (a confirmation button) sit on the right from 640px
 * and under the words below it. `role` and data-* attributes pass through (the
 * refusals are role="alert", as the booking tests read them).
 */
export function Notice({
  tone,
  title,
  icon: Icon = AlertTriangle,
  actions,
  children,
  className,
  ...rest
}: {
  tone: NoticeTone;
  title?: React.ReactNode;
  icon?: LucideIcon;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "className" | "children" | "title">) {
  return (
    <div
      {...rest}
      className={cn(
        "mb-[20px] flex flex-col gap-[12px] rounded-card border px-[16px] py-[14px] sm:flex-row sm:items-center sm:justify-between",
        TONE_SOFT[tone],
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-[10px]">
        <Icon size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
        <div className="min-w-0 text-body-sm leading-[19px] text-ink-2">
          {title && <p className="text-body font-semibold text-ink">{title}</p>}
          {children}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-[8px]">{actions}</div>}
    </div>
  );
}

/** One specialty chip: its link, its word, whether it is the one shown, and an optional count. */
export type ChoiceChip = { href: string; label: string; current: boolean; count?: number };

/**
 * The specialty chips of the booking forms: one link per specialty, the
 * current one marked. The rounded look of the shared FilterChips
 * (ui/filter-chips.tsx), with the two differences the booking screens and
 * their tests rely on: the current chip carries aria-current="true" (a choice
 * inside a form, not the page's own filter), and every link is named by its
 * label alone (aria-label), so a count beside it stays supplementary.
 */
export function ChoiceChips({ items, className }: { items: ChoiceChip[]; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap gap-[6px]", className)}>
      {items.map((it) => (
        <li key={it.href}>
          <Link
            href={it.href}
            aria-current={it.current ? "true" : undefined}
            aria-label={it.label}
            className={cn(
              "inline-flex h-[32px] items-center gap-[6px] whitespace-nowrap rounded-full border px-[12px] text-label motion-safe:transition-colors pointer-coarse:h-[38px]",
              it.current
                ? "border-accent-border bg-accent-soft font-semibold text-accent"
                : "border-line bg-surface text-ink-2 hover:border-line-2 hover:bg-surface-3 hover:text-ink active:bg-surface-2"
            )}
          >
            {it.label}
            {it.count !== undefined && (
              <span
                aria-hidden
                className={cn(
                  "min-w-[20px] rounded-full px-[6px] text-center text-micro font-semibold tnum",
                  it.current ? "bg-surface text-accent" : it.count ? "bg-surface-2 text-ink-2" : "text-ink-3"
                )}
              >
                {it.count.toLocaleString("en-IN")}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The last row of a booking form: what submitting does, in a sentence, and the
 * one primary button (the full width on a phone). On the card surface, so it
 * reads as the form's conclusion rather than another step.
 */
export function FormFooter({
  children,
  action,
  className,
}: {
  children: React.ReactNode;
  action: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-[12px] rounded-card border border-line bg-surface px-gutter-sm py-[14px] shadow-card sm:flex-row sm:items-center sm:justify-between sm:px-gutter",
        className
      )}
    >
      <div className="min-w-0 text-label text-ink-3">{children}</div>
      <div className="flex shrink-0 flex-col sm:flex-row">{action}</div>
    </div>
  );
}
