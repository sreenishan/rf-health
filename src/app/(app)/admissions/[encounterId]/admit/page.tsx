import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle, CalendarClock, Check } from "lucide-react";
import { and, desc, eq } from "drizzle-orm";
import {
  admission,
  bed as bedTable,
  clinicalNote,
  consultant,
  db,
  encounter,
  encounterPayer,
  patient,
  payer,
  ward as wardTable,
} from "@/lib/db";
import { admitPatient } from "@/app/actions/admission";
import { releaseBed, reserveBed } from "@/app/actions/beds";
import { canAct } from "@/lib/action-roles";
import { inr } from "@/lib/money";
import { cn, fmtDateTime } from "@/lib/utils";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { StatusBadge } from "@/components/ui/badge";
import { Field, FieldGrid, FormSection, Input, Select } from "@/components/ui/field";
import { PageHeader, Panel, Stat } from "@/components/ui/panel";
import { PatientHeader } from "@/components/patient-header";
import { BED_STATE_LABEL, loadBedBoard, type BoardBed, type BoardWard } from "../../../beds/board-data";
import { countPending, OccupancyMeter } from "../../../beds/board-ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { describeStay, openStays } from "@/lib/open-stay";
import { buttonVariants } from "@/components/ui/button";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/** How the stay was initiated. Drives nothing but the printed record and MIS. */
const ADMISSION_TYPES = ["Emergency", "Planned", "Referral", "Day Care"] as const;

/** The walkthrough collects a ₹20,000 deposit at the counter. */
const DEFAULT_ADVANCE = 20000;

/**
 * The tariff readout is pure CSS: every radio carries a marker class for its
 * ward, and the summary panel reveals the matching row through `group-has-*`
 * on the form. Written out literally because Tailwind only generates the class
 * strings it can actually see in the source — never build these by template.
 * One slot per ward in the tariff master; a ward past the last slot simply
 * shows no readout rather than the wrong one.
 */
const WARD_MARK = ["bedpick-w0", "bedpick-w1", "bedpick-w2", "bedpick-w3"] as const;
const WARD_REVEAL = [
  "group-has-[.bedpick-w0:checked]:block",
  "group-has-[.bedpick-w1:checked]:block",
  "group-has-[.bedpick-w2:checked]:block",
  "group-has-[.bedpick-w3:checked]:block",
] as const;
/** Hides the "nothing picked yet" prompt the moment any bed is chosen. */
const HIDE_WHEN_PICKED = "group-has-[.bedpick-any:checked]:hidden";

/**
 * An occupied bed is not merely dimmed — it is struck through with a flat
 * diagonal hatch, the standard "this slot is blocked" mark on any booking
 * grid, so a clerk never aims at one in the first place.
 */
const BLOCKED_HATCH = {
  backgroundImage:
    "repeating-linear-gradient(45deg, color-mix(in srgb, var(--color-info) 13%, transparent) 0 1px, rgb(0 0 0 / 0) 1px 6px)",
};

/** How far back "Admitted On" may reach; admitPatient enforces the same bound. */
const MAX_BACKDATE_DAYS = 7;

/**
 * `YYYY-MM-DDTHH:mm` in the machine's own timezone — the only format
 * `<input type="datetime-local">` accepts, and the one the server action reads
 * back with `Date.parse`. Never use `toISOString()` here: that is UTC, and would
 * shift the admission by 5½ hours on an IST laptop.
 */
function datetimeLocalValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export default async function AdmitPage({
  params,
  searchParams,
}: {
  params: Promise<{ encounterId: string }>;
  searchParams: Promise<{ bed?: string; when?: string; after?: string; stay?: string }>;
}) {
  const user = await requirePageAccess();
  const { encounterId: raw } = await params;
  const { bed: bedError, when: whenError, after, stay: stayRefused } = await searchParams;
  const encounterId = parseId(raw);
  if (!encounterId) notFound();

  const enc = (await db
      .select({
        id: encounter.id,
        status: encounter.status,
        department: encounter.department,
        startedAt: encounter.startedAt,
        endedAt: encounter.endedAt,
        consultantName: consultant.name,
        consultantQualification: consultant.qualification,
        patientId: patient.id,
      })
      .from(encounter)
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(eq(encounter.id, encounterId)))[0];
  if (!enc) notFound();

  // Forward-only: an encounter that already has a stay opened against it goes to
  // the board, never back through this form.
  const already = await db
      .select({ id: admission.id })
      .from(admission)
      .where(eq(admission.encounterId, encounterId));
  if (already.length > 0) redirect("/beds");

  const pt = (await db.select().from(patient).where(eq(patient.id, enc.patientId)))[0];
  if (!pt) notFound();

  // One open stay per patient (admitPatient refuses a second): while another
  // encounter of this patient holds a bed, no bed is offered here.
  const stays = await openStays(pt.id);

  // The consultant signs the note at the moment they advise admission — that
  // timestamp is the honest "advised at", not the encounter's own clock.
  const lastNote = (await db
      .select({ createdAt: clinicalNote.createdAt })
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, encounterId))
      .orderBy(desc(clinicalNote.createdAt)))[0];
  const advisedAt = lastNote?.createdAt ?? enc.endedAt ?? enc.startedAt;

  const breadcrumb = (
    <>
      <Link href="/admissions" className="hover:text-accent hover:underline">
        Admission Requests
      </Link>
      <span className="mx-1">/</span>
      <span>{pt.name}</span>
    </>
  );

  // The patient already holds a bed on another encounter: say where, and offer
  // no bed. Arriving here from a refused confirmation, say nothing was saved.
  if (stays.length > 0) {
    const refused = stayRefused === "open";
    const current = stays[0];
    // A bed still held for this request (reserved before the other stay
    // opened) blocks the ward for a request that cannot be admitted: show it,
    // and let the desk give it back.
    const reservedHere = await db
      .select({ id: bedTable.id, bedNumber: bedTable.bedNumber, wardName: wardTable.name })
      .from(bedTable)
      .innerJoin(wardTable, eq(wardTable.id, bedTable.wardId))
      .where(and(eq(bedTable.reservedEncounterId, encounterId), eq(bedTable.status, "reserved")));
    const canRelease = canAct(user.role, "releaseBed");
    return (
      <>
        <PageHeader title="Admit Patient" subtitle="A patient holds one bed at a time" breadcrumb={breadcrumb} />
        <PatientHeader patient={pt} right={<StatusBadge status={enc.status} />} />
        <div
          role="alert"
          data-open-stay
          className="mb-4 flex items-start gap-[10px] rounded-[12px] border border-critical-border bg-critical-soft px-[16px] py-[14px]"
        >
          <AlertTriangle size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0 text-critical" />
          <div className="min-w-0">
            <p className="text-[13.5px] font-semibold text-ink">
              {refused ? "Not admitted: " : ""}
              {pt.name} is already admitted
            </p>
            <ul className="mt-[2px] text-[13px] leading-[19px] text-ink-2">
              {stays.map((s) => (
                <li key={s.admissionId}>{describeStay(s)}</li>
              ))}
            </ul>
            <p className="mt-[4px] text-[13px] leading-[19px] text-ink-2">
              {refused ? "Nothing was saved and no bed was allotted. " : ""}A patient holds one bed at a
              time, so this request can be admitted only after that stay is discharged.
            </p>
            {reservedHere.map((h) => (
              <p key={h.id} data-held-bed className="mt-[4px] text-[13px] leading-[19px] text-ink-2">
                {h.wardName} · {h.bedNumber} is still reserved for this request, so nobody else can be
                admitted into it.{canRelease ? " Release it to give it back to the ward." : ""}
              </p>
            ))}
            <div className="mt-[12px] flex flex-wrap gap-[8px]">
              {canRelease &&
                reservedHere.map((h) => (
                  <form key={h.id} action={releaseBed}>
                    <input type="hidden" name="bedId" value={h.id} />
                    <SubmitButton variant="secondary">Release {h.bedNumber}</SubmitButton>
                  </form>
                ))}
              {current.bedId !== null && canAccess(user.role, `/beds/${current.bedId}`) && (
                <Link href={`/beds/${current.bedId}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
                  Open ward record
                </Link>
              )}
              <Link href="/admissions" className={buttonVariants({ variant: "secondary", size: "md" })}>
                Back to requests
              </Link>
            </div>
          </div>
        </div>
      </>
    );
  }

  // Who is footing this stay decides what a Private bed actually costs the
  // patient, so it belongs next to the tariff rather than three screens away.
  const cover = (await db
      .select({
        name: payer.name,
        type: payer.type,
        copayPercent: payer.copayPercent,
        coveredRoomRate: payer.coveredRoomRate,
        policyNo: encounterPayer.policyNo,
      })
      .from(encounterPayer)
      .innerJoin(payer, eq(payer.id, encounterPayer.payerId))
      .where(eq(encounterPayer.encounterId, encounterId)))[0];

  const board = await loadBedBoard();
  const vacantTotal = board.reduce((n, w) => n + w.vacant, 0);
  // A bed already held for this request is offered, and pre-selected.
  const heldBed = board.flatMap((w) => w.beds).find((b) => b.reservedFor?.encounterId === encounterId);
  const bedTotal = board.reduce((n, w) => n + w.total, 0);

  // Defaults to this moment; a clerk entering a patient who reached the ward
  // earlier back-dates it, by up to a week. Nothing later than now is offered —
  // the action clamps a future value anyway.
  const now = new Date();
  const nowValue = datetimeLocalValue(now);
  const minValue = datetimeLocalValue(new Date(now.getTime() - MAX_BACKDATE_DAYS * 24 * 60 * 60 * 1000));
  const bedFreeAt = Number(after);
  const whenMessage =
    whenError === "old"
      ? `Admitted On can be back-dated by at most ${MAX_BACKDATE_DAYS} days. Enter a time within the last week, or leave it at now.`
      : whenError === "bed" && Number.isFinite(bedFreeAt)
        ? `The chosen bed was occupied until ${fmtDateTime(new Date(bedFreeAt))}. Set Admitted On after that time, or pick another bed.`
        : null;

  return (
    <>
      <PageHeader
        title="Admit Patient"
        subtitle={`Allocate a bed, record the attendant and collect the admission advance · ${vacantTotal} of ${bedTotal} beds vacant`}
        breadcrumb={breadcrumb}
      />

      <PatientHeader
        patient={pt}
        right={
          <div className="flex items-center gap-3">
            <span className="text-right">
              <span className="microlabel block">Advised</span>
              <span className="tnum block text-[12px] leading-tight text-ink-2">
                {fmtDateTime(advisedAt)}
              </span>
            </span>
            <StatusBadge status={enc.status} />
          </div>
        }
      />

      {bedError && (
        <div className="mb-4 flex items-start gap-2 rounded border border-warn-border bg-warn-soft px-3 py-2 text-[12px] leading-snug text-warn">
          <AlertTriangle size={14} strokeWidth={2.5} className="mt-px shrink-0" />
          <p>
            {bedError === "taken"
              ? "That bed was allocated to another patient a moment ago. The board below is current. Pick another bed and confirm again."
              : "Select a bed from the board below before confirming or reserving."}
          </p>
        </div>
      )}

      {whenMessage && (
        <div className="mb-4 flex items-start gap-2 rounded border border-warn-border bg-warn-soft px-3 py-2 text-[12px] leading-snug text-warn">
          <AlertTriangle size={14} strokeWidth={2.5} className="mt-px shrink-0" />
          <p>{whenMessage}</p>
        </div>
      )}

      {/* Refused because another stay was open, which has been discharged since. */}
      {stayRefused === "open" && (
        <div className="mb-4 flex items-start gap-2 rounded border border-warn-border bg-warn-soft px-3 py-2 text-[12px] leading-snug text-warn">
          <AlertTriangle size={14} strokeWidth={2.5} className="mt-px shrink-0" />
          <p>
            Not admitted: the patient had another open stay when you confirmed. That stay has since
            been discharged. Pick a bed and confirm again.
          </p>
        </div>
      )}

      {/* `group` is what lets the summary panel react to the chosen bed with no
          client JavaScript at all — see WARD_REVEAL above. */}
      <form action={admitPatient} className="group space-y-4">
        <NoImplicitSubmit />
        <input type="hidden" name="encounterId" value={encounterId} />

        {/* ── Bed board picker ────────────────────────────────────────────────
            Radio inputs styled as tiles: the whole selection is plain HTML, so
            this page ships zero client JavaScript. */}
        <Panel
          className="overflow-hidden"
          bodyClassName="bg-surface-2 p-[16px]"
          title="Select a Bed"
          actions={
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <PickerLegend />
              <span className="tnum whitespace-nowrap text-[11px] text-ink-3">
                {vacantTotal} of {bedTotal} vacant
              </span>
            </div>
          }
        >
          {heldBed && (
            <p className="mb-[12px] flex items-center gap-[8px] rounded-[8px] border border-done-border bg-done-soft px-[12px] py-[8px] text-[12.5px] text-done">
              <CalendarClock size={15} strokeWidth={2} />
              {heldBed.bedNumber} is reserved for this patient and is selected below.
            </p>
          )}
          {board.map((w, i) => (
            <WardPicker key={w.id} ward={w} mark={WARD_MARK[i]} encounterId={encounterId} />
          ))}
        </Panel>

        <div className="grid grid-cols-12 items-start gap-4">
          {/* ── Attendant, type, advance ───────────────────────────────────── */}
          <Panel className="col-span-12 xl:col-span-8" title="Admission Details">
            <FormSection title="Attendant">
              <FieldGrid>
                <Field label="Attendant Name" required span={6}>
                  <Input name="attendantName" required autoComplete="off" />
                </Field>
                <Field
                  label="Attendant Phone"
                  required
                  span={6}
                  hint="10-digit mobile number. The ward calls this number."
                >
                  <Input
                    name="attendantPhone"
                    type="tel"
                    inputMode="numeric"
                    placeholder="98490 12345"
                    required
                  />
                </Field>
              </FieldGrid>
            </FormSection>

            <FormSection title="Stay & Advance">
              <FieldGrid>
                <Field label="Admission Type" required span={4}>
                  <Select name="admissionType" defaultValue="Planned" required>
                    {ADMISSION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field
                  label="Advance Collected"
                  required
                  span={4}
                  hint={`Whole rupees. ${inr(DEFAULT_ADVANCE)} is the standard deposit.`}
                >
                  <Input
                    name="advanceAmount"
                    type="number"
                    min={0}
                    step={500}
                    defaultValue={DEFAULT_ADVANCE}
                    required
                    className="tnum"
                  />
                </Field>
                <Field
                  label="Admitted On"
                  required
                  span={4}
                  hint="Defaults to now; back-date it, up to a week, if the patient reached the ward earlier."
                >
                  <Input
                    name="admittedAt"
                    type="datetime-local"
                    defaultValue={nowValue}
                    min={minValue}
                    max={nowValue}
                    step={60}
                    required
                    className="tnum"
                  />
                </Field>
              </FieldGrid>
            </FormSection>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
              <p className="max-w-[46ch] text-[11px] leading-snug text-ink-3">
                Confirming opens the stay, marks the bed occupied on the board and moves the
                encounter to Admitted. Room rent bills each 24-hour period from the admitted-on
                time.
              </p>
              <div className="flex items-center gap-3">
                <Link
                  href="/admissions"
                  className="text-[12px] text-ink-3 hover:text-accent hover:underline"
                >
                  Back to requests
                </Link>
                <input type="hidden" name="returnTo" value={`/admissions/${encounterId}/admit`} />
                {/* Holds the selected bed without admitting: the attendant and
                    advance are not needed yet, so the form is not validated. */}
                <SubmitButton variant="secondary" size="lg" formAction={reserveBed} formNoValidate>
                  <CalendarClock size={15} strokeWidth={2} />
                  Reserve Selected Bed
                </SubmitButton>
                <SubmitButton size="lg">
                  Confirm Admission
                </SubmitButton>
              </div>
            </div>
          </Panel>

          {/* ── What this admission already knows ──────────────────────────── */}
          <Panel className="col-span-12 xl:col-span-4" title="This Admission">
            <div className="space-y-3">
              <Stat
                label="Advised By"
                value={
                  <>
                    {enc.consultantName}
                    <span className="mt-0.5 block text-[11px] font-normal leading-tight text-ink-3">
                      {enc.consultantQualification}
                    </span>
                  </>
                }
              />
              <Stat label="Department" value={enc.department} />
              <Stat
                label="Payer"
                value={
                  cover ? (
                    <>
                      {cover.name}
                      <span className="mt-0.5 block text-[11px] font-normal leading-tight text-ink-3">
                        {cover.type === "cash"
                          ? "Self-paying: the whole bill is the patient's."
                          : `${cover.copayPercent}% co-pay${
                              cover.policyNo ? ` · ${cover.policyNo}` : ""
                            }`}
                      </span>
                    </>
                  ) : (
                    "Cash"
                  )
                }
              />
            </div>

            {/* The one thing on this panel that is not yet decided — and it
                fills itself in from the radio above, with no JavaScript. */}
            <div className="mt-3.5 border-t border-line pt-3">
              <div className="microlabel mb-1.5">Selected Bed</div>
              <p className={cn("text-[12px] leading-snug text-ink-3", HIDE_WHEN_PICKED)}>
                No bed chosen yet. Pick one on the board above and its ward tariff appears here.
              </p>
              {board.map((w, i) =>
                WARD_REVEAL[i] ? (
                  <div key={w.id} className={cn("hidden", WARD_REVEAL[i])}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[13px] font-medium leading-tight text-ink">
                        {w.name}
                      </span>
                      <span className="tnum shrink-0 text-[12.5px] font-semibold leading-tight text-ink">
                        {inr(w.dailyRate)}
                        <span className="font-normal text-ink-3">/day</span>
                      </span>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-snug text-ink-3">
                      {coverLine(w.dailyRate, cover)}
                    </p>
                  </div>
                ) : null
              )}
            </div>

            <div className="mt-3.5 border-t border-line pt-3">
              <div className="microlabel mb-1.5">Where The Advance Goes</div>
              <p className="text-[11.5px] leading-snug text-ink-3">
                The advance is held against this stay and set off on the final bill at discharge:
                room rent, consultations, investigations and pharmacy, less whatever the payer
                bears.
              </p>
            </div>
          </Panel>
        </div>
      </form>
    </>
  );
}

/** What the chosen ward's tariff means once the payer's room cap is applied. */
function coverLine(
  dailyRate: number,
  cover?: { name: string; type: string; coveredRoomRate: number }
): string {
  if (!cover || cover.type === "cash") {
    return "Self-paying: the full room rent is billed to the patient.";
  }
  const differential = Math.max(0, dailyRate - cover.coveredRoomRate);
  if (differential === 0) {
    return `Within ${cover.name}'s room cover of ${inr(cover.coveredRoomRate)}/day, so no room differential.`;
  }
  return `${cover.name} covers ${inr(cover.coveredRoomRate)}/day; ${inr(
    differential
  )}/day is a patient-borne room differential.`;
}

/** Can this request take the bed: vacant, or already reserved for it. */
function allocatable(b: BoardBed, encounterId: number): boolean {
  return b.state === "vacant" || (b.state === "reserved" && b.reservedFor?.encounterId === encounterId);
}

/** What a blocked tile says instead of a tariff. */
function blockedLine(b: BoardBed): string {
  if (b.occupant) return b.occupant.patientName;
  if (b.state === "reserved") return b.reservedFor ? `Reserved: ${b.reservedFor.patientName}` : "Reserved";
  if (b.state === "maintenance") return b.note ? `Maintenance: ${b.note}` : "Maintenance";
  return BED_STATE_LABEL[b.state];
}

function WardPicker({
  ward,
  mark,
  encounterId,
}: {
  ward: BoardWard;
  mark?: string;
  encounterId: number;
}) {
  return (
    <section className="mt-3 border-t border-line-2 pt-3 first:mt-0 first:border-t-0 first:pt-0">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="flex items-baseline gap-2 text-[12.5px] font-semibold tracking-[-0.005em] text-ink">
          {ward.name}
          <span className="tnum text-[11px] font-normal text-ink-3">
            {inr(ward.dailyRate)}/day
          </span>
        </h3>
        <span className="flex items-center gap-2">
          <OccupancyMeter
            occupied={ward.occupied}
            pending={countPending(ward.beds)}
            total={ward.total}
            className="w-[64px]"
          />
          <span className="tnum text-[11px] text-ink-3">
            {ward.vacant} of {ward.total} vacant
          </span>
        </span>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-1.5">
        {ward.beds.map((b) =>
          !allocatable(b, encounterId) ? (
            <div
              key={b.id}
              aria-disabled="true"
              title={`${b.bedNumber} · ${blockedLine(b)}`}
              style={b.occupant ? BLOCKED_HATCH : undefined}
              className={cn(
                "flex h-[50px] cursor-not-allowed flex-col rounded-[4px] border border-l-[3px] py-[5px] pl-[10px] pr-[6px]",
                b.occupant
                  ? "border-info-border border-l-info bg-info-soft"
                  : b.state === "reserved"
                    ? "border-done-border border-l-done bg-done-soft"
                    : b.state === "cleaning"
                      ? "border-clean-border border-l-clean bg-clean-soft"
                      : "border-line-2 border-l-ink-3 bg-surface-3"
              )}
            >
              <span
                className={cn(
                  "tnum shrink-0 text-[12.5px] font-semibold leading-[13px]",
                  b.occupant ? "text-info" : "text-ink-3"
                )}
              >
                {b.bedNumber}
              </span>
              <span className="mt-[3px] line-clamp-2 break-words text-[10px] leading-[11px] text-ink-3">
                {blockedLine(b)}
              </span>
            </div>
          ) : (
            <label key={b.id} className="relative block">
              <input
                type="radio"
                name="bedId"
                value={b.id}
                required
                defaultChecked={b.state === "reserved"}
                className={cn("peer sr-only bedpick-any", mark)}
              />
              <span
                data-interactive
                className={cn(
                  "flex h-[50px] cursor-pointer flex-col rounded-[4px] border border-l-[3px] border-line-2 border-l-ok bg-white py-[5px] pl-[10px] pr-[6px] text-ink shadow-[var(--shadow-card)]",
                  "hover:bg-accent-soft hover:shadow-[var(--shadow-pop)]",
                  // Selected reads as a solid accent block across a 42-tile
                  // board — fill, halo and check, not a border change.
                  "peer-checked:border-accent peer-checked:bg-accent peer-checked:text-white",
                  "peer-checked:shadow-[0_0_0_2px_var(--color-accent-border),var(--shadow-pop)]",
                  "peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent"
                )}
              >
                <span className="tnum shrink-0 text-[12.5px] font-semibold leading-[13px]">
                  {b.bedNumber}
                </span>
                <span className="tnum mt-[3px] shrink-0 text-[10px] leading-[11px]">
                  {inr(ward.dailyRate)}/day
                </span>
              </span>
              {/* Both markers are siblings of the input, which is what lets
                  `peer-checked:` swap them without a line of script. */}
              <span
                aria-hidden
                className="pointer-events-none absolute right-[7px] top-[7px] h-[6px] w-[6px] rounded-full bg-ok peer-checked:hidden"
              />
              <Check
                aria-hidden
                size={13}
                strokeWidth={3.5}
                className="pointer-events-none absolute right-[5px] top-[5px] hidden text-white peer-checked:block"
              />
            </label>
          )
        )}
      </div>
    </section>
  );
}

/** The states that matter when choosing, drawn the way the tiles are drawn. */
function PickerLegend() {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink-3">
      <span className="flex items-center gap-1.5">
        <span className="block h-3 w-[18px] rounded-[2px] border border-l-[3px] border-line-2 border-l-ok bg-white" />
        Vacant
      </span>
      <span className="flex items-center gap-1.5">
        <span className="block h-3 w-[18px] rounded-[2px] border border-accent bg-accent" />
        Selected
      </span>
      <span className="flex items-center gap-1.5">
        <span
          style={BLOCKED_HATCH}
          className="block h-3 w-[18px] rounded-[2px] border border-l-[3px] border-info-border border-l-info bg-info-soft"
        />
        Occupied
      </span>
      <span className="flex items-center gap-1.5">
        <span className="block h-3 w-[18px] rounded-[2px] border border-l-[3px] border-line-2 border-l-ink-3 bg-surface-3" />
        Unavailable
      </span>
    </span>
  );
}
