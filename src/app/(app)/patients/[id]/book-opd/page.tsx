import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarPlus } from "lucide-react";
import { and, asc, eq, gte, lt, sql } from "drizzle-orm";
import { db, patient, consultant, encounter, payer, first } from "@/lib/db";
import { bookOpdVisit } from "@/app/actions/patients";
import { PatientHeader } from "@/components/patient-header";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Field, FieldGrid, Select } from "@/components/ui/field";
import { Button, buttonVariants } from "@/components/ui/button";
import { canAct } from "@/lib/action-roles";
import { ENCOUNTER_STATUS, ENCOUNTER_STATUS_ORDER } from "@/lib/constants";
import { bookableSpecialties } from "@/lib/specialties";
import { cn, fmtDate } from "@/lib/utils";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

const PAYER_TYPE_LABEL: Record<string, string> = {
  cash: "Self-paying",
  tpa: "TPA",
  corporate: "Corporate",
};

/**
 * Step 3 — department, then consultant, then who is paying.
 *
 * The department switch is a link that rewrites `?department=`; the consultant
 * list is re-queried on the server. No client state, so the back button and a
 * copied URL both land exactly where the clerk was.
 *
 * The three steps are numbered and read top to bottom. The middle one is the
 * decision that actually matters — who the patient sees, and how full that
 * consultant's list already is — so it is the panel with the most room.
 */

/** Numbered step head. Neutral, not accent: a sequence marker is not an action. */
function StepTitle({ n, label, note }: { n: number; label: string; note?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold leading-none text-white tnum">
        {n}
      </span>
      <span className="text-[12px] font-semibold tracking-[-0.005em] text-ink">{label}</span>
      {note && <span className="truncate text-[11px] text-ink-3">{note}</span>}
    </span>
  );
}

export default async function BookOpdPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ department?: string }>;
}) {
  const user = await requirePageAccess();
  const { id } = await params;
  const { department } = await searchParams;

  const patientId = Number(id);
  if (!Number.isInteger(patientId)) notFound();

  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();

  // Roles that can open the register (a doctor, billing) reach this address
  // too, but only the front desk books. Say so instead of showing a form the
  // server would refuse.
  if (!canAct(user.role, "bookOpdVisit")) {
    return (
      <>
        <PageHeader
          title="Book OPD Visit"
          breadcrumb={
            <>
              <Link href="/patients" className="hover:text-accent hover:underline">
                Patients
              </Link>
              <span className="mx-1.5">/</span>
              <Link href={`/patients/${p.id}`} className="hover:text-accent hover:underline">
                <span className="tnum">{p.uhid}</span>
              </Link>
              <span className="mx-1.5">/</span>
              <span>Book OPD Visit</span>
            </>
          }
        />
        <PatientHeader patient={p} />
        <Panel>
          <EmptyState
            icon={<CalendarPlus strokeWidth={1.5} />}
            title="OPD visits are booked at the front desk"
            message={`Your role can view ${p.name}'s record but cannot book a visit. Ask the front desk to book the OPD visit and the patient will join today's queue.`}
            action={
              <Link href={`/patients/${p.id}`} className={buttonVariants({ variant: "secondary" })}>
                Back to patient record
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  // How many consultants sit behind each department tab, so the clerk can see
  // the choice is real before spending a click on it.
  const perDept = new Map<string, number>();
  for (const r of (await db
      .select({ department: consultant.department, n: sql<number>`count(*)::int` })
      .from(consultant)
      .groupBy(consultant.department))) {
    perDept.set(r.department, r.n);
  }
  // Active specialties with at least one consultant, in master order.
  const departments = await bookableSpecialties([...perDept.keys()].map((d) => ({ department: d })));

  const selected = departments.find((d) => d === department) ?? departments[0];
  if (!selected) {
    return (
      <>
        <PageHeader title="Book OPD Visit" />
        <PatientHeader patient={p} />
        <Panel>
          <EmptyState
            icon={<CalendarPlus strokeWidth={1.5} />}
            title="No consultant to book with"
            message="No active specialty has a consultant yet. An administrator adds them in Masters, under Specialties and Consultants."
            action={
              <Link href={`/patients/${p.id}`} className={buttonVariants({ variant: "secondary" })}>
                Back to patient record
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  const doctors = await db
      .select()
      .from(consultant)
      .where(eq(consultant.department, selected))
      .orderBy(asc(consultant.name));

  const payers = await db.select().from(payer).orderBy(asc(payer.id));
  // Cash is the default: most walk-ins at the counter pay themselves.
  const defaultPayer = payers.find((x) => x.type === "cash") ?? payers[0];

  // How many patients each consultant already has on today's list — the one
  // number that actually decides who the clerk books.
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const loadToday = new Map<number, number>();
  for (const r of (await db
      .select({ consultantId: encounter.consultantId, n: sql<number>`count(*)::int` })
      .from(encounter)
      .where(
        and(
          eq(encounter.type, "opd"),
          gte(encounter.startedAt, dayStart),
          lt(encounter.startedAt, dayEnd)
        )
      )
      .groupBy(encounter.consultantId))) {
    loadToday.set(r.consultantId, r.n);
  }

  const busiest = Math.max(1, ...doctors.map((c) => loadToday.get(c.id) ?? 0));
  const deptLoad = doctors.reduce((n, c) => n + (loadToday.get(c.id) ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Book OPD Visit"
        subtitle={`Out-patient department · ${fmtDate(now)}`}
        breadcrumb={
          <>
            <Link href="/patients" className="hover:text-accent hover:underline">
              Patients
            </Link>
            <span className="mx-1.5">/</span>
            <Link href={`/patients/${p.id}`} className="hover:text-accent hover:underline">
              <span className="tnum">{p.uhid}</span>
            </Link>
            <span className="mx-1.5">/</span>
            <span>Book OPD Visit</span>
          </>
        }
      />

      <PatientHeader patient={p} />

      {/* ── 1 · Department ─────────────────────────────────────────────────
          Links, not client state — the URL is the selection, so back and a
          pasted link both land on the same list of consultants. */}
      <Panel
        title={<StepTitle n={1} label="Department" />}
        className="mb-4"
        bodyClassName="p-[16px]"
      >
        <div className="flex flex-wrap gap-1.5">
          {departments.map((d) => {
            const active = d === selected;
            return (
              <Link
                key={d}
                href={`/patients/${p.id}/book-opd?department=${encodeURIComponent(d)}`}
                aria-current={active ? "true" : undefined}
                // The consultant count is supplementary: the link is named for
                // the department alone, so what it announces is what it does.
                aria-label={d}
                className={cn(
                  "inline-flex h-9 items-center gap-2 rounded-[5px] border px-3 text-[13px] leading-none",
                  active
                    ? "border-accent bg-accent-soft font-semibold text-accent shadow-[inset_0_0_0_1px_var(--color-accent-border)]"
                    : "border-line-2 bg-white text-ink-2 shadow-[var(--shadow-card)] hover:border-ink-3/40 hover:bg-surface-3"
                )}
              >
                {d}
                <span
                  aria-hidden
                  className={cn(
                    "rounded px-1 py-px text-[10.5px] font-semibold tnum",
                    active ? "bg-white/70 text-accent" : "bg-surface-2 text-ink-3"
                  )}
                >
                  {perDept.get(d) ?? 0}
                </span>
              </Link>
            );
          })}
        </div>
      </Panel>

      <form action={bookOpdVisit}>
        {/* No department field: bookOpdVisit files the visit under the chosen consultant's specialty. */}
        <input type="hidden" name="patientId" value={p.id} />

        {/* ── 2 · Consultant ─────────────────────────────────────────────── */}
        <Panel
          title={<StepTitle n={2} label="Consultant" note={`· ${selected}`} />}
          bodyClassName="p-0"
          className="mb-4"
          actions={
            <span className="text-[11px] text-ink-3 tnum">
              On duty {fmtDate(now)} · {deptLoad} booked in this department today
            </span>
          }
        >
          <Table>
            <THead>
              <tr>
                <TH className="w-9" />
                <TH className="w-[240px]">Consultant</TH>
                <TH>Qualification</TH>
                <TH className="w-[140px]">Reg. No.</TH>
                <TH className="w-[164px]" numeric>
                  Booked Today
                </TH>
              </tr>
            </THead>
            <TBody>
              {doctors.map((c, i) => {
                const inputId = `consultant-${c.id}`;
                const booked = loadToday.get(c.id) ?? 0;
                return (
                  // The whole row is the control: every cell is a <label> for
                  // the radio, and the checked row takes the accent ground plus
                  // a left marker so the selection is unmistakable.
                  <TR key={c.id} clickable className="relative has-[:checked]:bg-accent-soft">
                    <TD className="relative pr-0">
                      <input
                        id={inputId}
                        type="radio"
                        name="consultantId"
                        value={c.id}
                        required
                        defaultChecked={i === 0}
                        className="peer h-3.5 w-3.5 accent-accent align-middle"
                      />
                      <span
                        aria-hidden
                        className="absolute inset-y-0 left-0 hidden w-[3px] bg-accent peer-checked:block"
                      />
                    </TD>
                    <TD className="p-0">
                      <label
                        htmlFor={inputId}
                        className="flex h-12 cursor-pointer items-center gap-2.5 px-2.5"
                      >
                        {c.photoUrl ? (
                          // Decorative — the consultant's name is right beside it.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={c.photoUrl}
                            alt=""
                            width={32}
                            height={32}
                            className="h-8 w-8 shrink-0 rounded-full ring-1 ring-line-2"
                          />
                        ) : null}
                        <span className="min-w-0 truncate text-[13.5px] font-semibold leading-tight tracking-[-0.01em] text-ink">
                          {c.name}
                        </span>
                      </label>
                    </TD>
                    <TD className="p-0">
                      <label
                        htmlFor={inputId}
                        className="flex h-12 cursor-pointer items-center px-2.5 text-ink-2"
                      >
                        {c.qualification}
                      </label>
                    </TD>
                    <TD className="p-0">
                      <label
                        htmlFor={inputId}
                        className="flex h-12 cursor-pointer items-center px-2.5 text-[12px] tnum text-ink-2"
                      >
                        {c.regNo}
                      </label>
                    </TD>
                    <TD className="p-0">
                      <label
                        htmlFor={inputId}
                        className="flex h-12 cursor-pointer items-center justify-end gap-2.5 px-2.5"
                      >
                        {/* Relative load, so a full list is visible without
                            reading the number. Neutral by design — the accent
                            belongs to the selection, not to a measure. */}
                        <span
                          aria-hidden
                          className="h-1 w-[56px] overflow-hidden rounded-full bg-surface-2"
                        >
                          <span
                            className="block h-full rounded-full bg-ink-3"
                            style={{ width: `${Math.round((booked / busiest) * 100)}%` }}
                          />
                        </span>
                        <span className="w-4 text-right text-[13px] font-medium tnum text-ink">
                          {booked}
                        </span>
                      </label>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Panel>

        {/* ── 3 · Payer ──────────────────────────────────────────────────── */}
        <Panel
          title={<StepTitle n={3} label="Payer" />}
          className="mb-4"
          bodyClassName="px-[20px] py-[16px]"
        >
          <FieldGrid>
            <Field
              label="Billed to"
              required
              span={6}
              hint="Every charge on this encounter splits against this payer. Set it now; it is not asked again at the billing counter."
            >
              <Select name="payerId" required defaultValue={String(defaultPayer.id)}>
                {payers.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} ·{" "}
                    {x.type === "cash"
                      ? "patient pays in full"
                      : `${PAYER_TYPE_LABEL[x.type]}, ${x.copayPercent}% patient co-pay`}
                  </option>
                ))}
              </Select>
            </Field>
          </FieldGrid>
        </Panel>

        <div className="flex items-center justify-between gap-4 rounded-md border border-line bg-white px-3.5 py-2.5 shadow-[var(--shadow-card)]">
          <p className="text-[11.5px] text-ink-3">
            The visit joins today&rsquo;s OPD queue as{" "}
            <span className="font-semibold text-ink">
              {ENCOUNTER_STATUS[ENCOUNTER_STATUS_ORDER[0]]}
            </span>{" "}
            and moves forward from there.
          </p>
          <Button type="submit" size="lg">
            <CalendarPlus size={15} strokeWidth={2} />
            Book OPD Visit
          </Button>
        </div>
      </form>
    </>
  );
}
