import Link from "next/link";
import { Search, UserPlus, UserRoundSearch } from "lucide-react";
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
 * The bespoke layer the two scheduling screens share — the instrument-panel
 * figure, the numbered step head, and the patient picker that both the booking
 * form and casualty intake open with. Nothing here is general enough for
 * `@/components/ui`; it is this module's own dialect.
 */

/* ── Instrument panel ─────────────────────────────────────────────────────── */

const FIGURE_TONE = {
  default: "text-ink",
  muted: "text-ink-3",
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
} as const;

/**
 * One reading above a board: a large tabular numeral under a small uppercase
 * caption. The figure is the headline and the caption is the fine print — at a
 * counter this strip is read at arm's length, before anything else on screen.
 */
export function Figure({
  label,
  value,
  tone = "default",
  after,
}: {
  label: string;
  value: React.ReactNode;
  tone?: keyof typeof FIGURE_TONE;
  after?: React.ReactNode;
}) {
  return (
    <Stat
      label={label}
      value={
        <span className="flex items-baseline gap-2.5">
          <span
            className={cn(
              "text-[24px] font-semibold leading-none tracking-[-0.03em]",
              FIGURE_TONE[tone]
            )}
          >
            {value}
          </span>
          {after && <span className="self-center">{after}</span>}
        </span>
      }
    />
  );
}

/** Hairline between readings — a strip of figures, not a row of cards. */
export function FigureRule() {
  return <span aria-hidden className="h-8 w-px shrink-0 self-center bg-line" />;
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

/** Numbered step head. Neutral, not accent: a sequence marker is not an action. */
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
 * A search that finds nobody offers "Register Patient" only to a role that may
 * open /patients/new (`canRegister`: canAccess for the signed-in role, as every
 * link to another module's screen is checked); any other role (a nurse at the
 * casualty intake) is told to ask the front desk instead of being sent to No
 * access (CD-1).
 */
export async function PatientPicker({
  step,
  path,
  carry,
  q,
  selected,
  note,
  canRegister,
}: {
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
              <UserRoundSearch size={13} strokeWidth={2} />
              Change patient
            </Link>
          }
        />
        <input type="hidden" name="patientId" value={selected.id} />
      </>
    );
  }

  const results = await searchPatients(q);

  return (
    <Panel
      className="mb-4"
      bodyClassName="p-0"
      title={<StepTitle n={step} label="Patient" note={note} />}
      actions={
        <span className="text-[11px] text-ink-3">
          {q ? `${results.length} matching “${q}”` : "Most recent registrations"}
        </span>
      }
    >
      {/* GET, not client state: the search term becomes `?q=` and everything
          already chosen rides along in hidden fields, so a search never loses
          the slot the clerk came in from. */}
      <form method="get" action={path} className="flex items-center gap-2 border-b border-line p-2.5">
        {Object.entries(carry).map(([k, v]) =>
          v === undefined || String(v).trim() === "" ? null : (
            <input key={k} type="hidden" name={k} value={String(v)} />
          )
        )}
        <span className="relative flex-1">
          <Search
            size={13}
            strokeWidth={2}
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3"
          />
          <Input
            name="q"
            defaultValue={q}
            aria-label="Search patients by name, UHID or phone"
            placeholder="Name, UHID or phone, e.g. Meenakshi Iyer, RFH/2026/00042, 98450…"
            className="pl-7"
          />
        </span>
        <button type="submit" className={buttonVariants({ variant: "secondary", size: "md" })}>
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
                <UserPlus size={14} strokeWidth={2} />
                Register Patient
              </Link>
            ) : (
              <p data-register-hint className="text-[13px] font-medium leading-[20px] text-ink-2">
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
              <TH className="w-[136px]">UHID</TH>
              <TH className="w-[82px]">Age / Sex</TH>
              <TH className="w-[124px]">Phone</TH>
              <TH className="w-[150px]">Registered</TH>
            </tr>
          </THead>
          <TBody>
            {results.map((p) => (
              <TR key={p.id} clickable className="relative">
                <TD className="whitespace-nowrap">
                  <Link
                    href={withParams(path, { ...carry, q, patientId: p.id })}
                    className="font-semibold tracking-[-0.005em] text-ink after:absolute after:inset-0 hover:text-accent"
                  >
                    {p.name}
                  </Link>
                </TD>
                <TDCode>{p.uhid}</TDCode>
                <TD className="tnum text-ink-2">{ageSex(p.age, p.sex)}</TD>
                <TD className="tnum text-ink-2">{p.phone}</TD>
                <TD className="text-[12px] text-ink-2">{fmtDate(p.createdAt)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Panel>
  );
}
