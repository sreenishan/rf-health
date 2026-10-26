import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle, CalendarClock, Check, LogOut } from "lucide-react";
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
import { PageHeader, Panel } from "@/components/ui/panel";
import { RailBlock, RailList, RailRow } from "@/components/ui/rail-list";
import { PatientHeader } from "@/components/patient-header";
import { BED_STATE_LABEL, loadBedBoard, type BoardBed, type BoardWard } from "../../../beds/board-data";
import { BED_STATE_TONE, countPending, OccupancyMeter } from "../../../beds/board-ui";
import { TONE_TEXT, type StatusTone } from "@/components/ui/tone";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { describeStay, openStays } from "@/lib/open-stay";
import { buttonVariants } from "@/components/ui/button";
import { parseId } from "@/lib/ids";
import { BackLink } from "@/components/back-link";

export const dynamic = "force-dynamic";

/** How the stay was initiated. Drives nothing but the printed record and MIS. */
const ADMISSION_TYPES = ["Emergency", "Planned", "Referral", "Day Care"] as const;

/** The walkthrough collects a ₹20,000 deposit at the counter. */
const DEFAULT_ADVANCE = 20000;

/**
 * The tariff readout is pure CSS: every radio carries a marker class for its
 * ward, and the summary panel reveals the matching row through `group-has-*`
 * on the form. Written out literally because Tailwind only generates the class
 * strings it can actually see in the source: never build these by template.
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
/** The Selected Bed well: a dashed empty slot until a bed is chosen, then the accent's soft ground. */
const PICKED_WELL =
  "group-has-[.bedpick-any:checked]:border-solid group-has-[.bedpick-any:checked]:border-accent-border group-has-[.bedpick-any:checked]:bg-accent-soft";

/**
 * An occupied bed is not merely dimmed: it is struck through with a flat
 * diagonal hatch in its state's tone, the standard "this slot is blocked" mark
 * on any booking grid, so a clerk never aims at one in the first place. Only
 * the info and warn tones (occupied, discharge pending) are hatched.
 */
const blockedHatch = (tone: StatusTone) => ({
  backgroundImage: `repeating-linear-gradient(45deg, color-mix(in srgb, var(--color-${tone}) 13%, transparent) 0 1px, rgb(0 0 0 / 0) 1px 6px)`,
});

/**
 * The picker's tile edges, in the shared status tones: a free bed is a raised
 * white tile on an ok rail (it invites the click); a blocked one is flat and
 * tinted in its state's tone on the Bed Board (BED_STATE_TONE in beds/board-ui),
 * so a bed reads the same on both: occupied info, discharge pending warn,
 * reserved done, cleaning clean, out of service grey.
 */
const TILE_FREE = "border-line-2 border-l-ok bg-surface";
const TILE_BLOCKED: Record<StatusTone, string> = {
  neutral: "border-line-2 border-l-ink-3 bg-surface-3",
  info: "border-info-border border-l-info bg-info-soft",
  ok: "border-ok-border border-l-ok bg-ok-soft",
  warn: "border-warn-border border-l-warn bg-warn-soft",
  critical: "border-critical-border border-l-critical bg-critical-soft",
  done: "border-done-border border-l-done bg-done-soft",
  clean: "border-clean-border border-l-clean bg-clean-soft",
};

/** How far back "Admitted On" may reach; admitPatient enforces the same bound. */
const MAX_BACKDATE_DAYS = 7;

/**
 * `YYYY-MM-DDTHH:mm` in the machine's own timezone: the only format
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

/**
 * Admit Patient: allocate a bed, record the attendant and collect the
 * admission advance, for one visit a consultant advised admission for.
 *
 * On the shared design system (Wave 4): no page breadcrumb (the header's is
 * the one Breadcrumb navigation; Back to Requests is the header action and the
 * page's one way back), the notices on the tone panels, the bed picker's tiles
 * on the shared tones, and what the admission already knows as a rail list
 * beside the details.
 *
 * Test hooks kept: `[data-open-stay]` and `[data-held-bed]` on the one-stay
 * refusal; each bed is a `<label>` whose direct child is the `bedId` radio and
 * whose first line is the bed number; one `<section>` with an `<h3>` per ward;
 * the `[data-interactive]` tile; the held bed's "<bed> is reserved for this
 * patient and is selected below."; the field labels; the form opens on
 * NoImplicitSubmit and its first button is Reserve Selected Bed.
 */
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

  // The consultant signs the note at the moment they advise admission: that
  // timestamp is the honest "advised at", not the encounter's own clock.
  const lastNote = (await db
      .select({ createdAt: clinicalNote.createdAt })
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, encounterId))
      .orderBy(desc(clinicalNote.createdAt)))[0];
  const advisedAt = lastNote?.createdAt ?? enc.endedAt ?? enc.startedAt;

  // The way back to the worklist, where the page breadcrumb used to be.
  const backToRequests = (
    <BackLink href="/admissions">Back to Requests</BackLink>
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
    const openWardRecord = current.bedId !== null && canAccess(user.role, `/beds/${current.bedId}`);
    return (
      <>
        <PageHeader title="Admit Patient" subtitle="A patient holds one bed at a time" actions={backToRequests} />
        <PatientHeader patient={pt} right={<StatusBadge status={enc.status} />} />
        <div
          role="alert"
          data-open-stay
          className="mb-[20px] flex items-start gap-[12px] rounded-card border border-critical-border bg-critical-soft px-gutter-sm py-[14px] text-body-sm sm:px-gutter"
        >
          <AlertTriangle size={16} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0 text-critical" />
          <div className="min-w-0">
            <p className="font-semibold text-ink">
              {refused ? "Not admitted: " : ""}
              {pt.name} is already admitted
            </p>
            <ul className="mt-[4px] text-body-sm text-ink-2">
              {stays.map((s) => (
                <li key={s.admissionId}>{describeStay(s)}</li>
              ))}
            </ul>
            <p className="mt-[6px] text-body-sm text-ink-2">
              {refused ? "Nothing was saved and no bed was allotted. " : ""}A patient holds one bed at a
              time, so this request can be admitted only after that stay is discharged.
            </p>
            {reservedHere.map((h) => (
              <p key={h.id} data-held-bed className="mt-[6px] text-body-sm text-ink-2">
                {h.wardName} · {h.bedNumber} is still reserved for this request, so nobody else can be
                admitted into it.{canRelease ? " Release it to give it back to the ward." : ""}
              </p>
            ))}
            {/* The way back to the requests is the header action. */}
            {((canRelease && reservedHere.length > 0) || openWardRecord) && (
              <div className="mt-[14px] flex flex-wrap gap-[8px]">
                {canRelease &&
                  reservedHere.map((h) => (
                    <form key={h.id} action={releaseBed}>
                      <input type="hidden" name="bedId" value={h.id} />
                      <SubmitButton variant="secondary">Release {h.bedNumber}</SubmitButton>
                    </form>
                  ))}
                {openWardRecord && (
                  <Link href={`/beds/${current.bedId}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
                    Open Ward Record
                  </Link>
                )}
              </div>
            )}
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
  // earlier back-dates it, by up to a week. Nothing later than now is offered:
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
        actions={backToRequests}
      />

      <PatientHeader
        patient={pt}
        right={
          <div className="flex items-center gap-[12px]">
            <span className="text-right">
              <span className="microlabel block">Advised</span>
              <span className="block text-label tnum text-ink-2">{fmtDateTime(advisedAt)}</span>
            </span>
            <StatusBadge status={enc.status} />
          </div>
        }
      />

      {bedError && (
        <Notice>
          {bedError === "taken"
            ? "That bed was allocated to another patient a moment ago. The board below is current. Pick another bed and confirm again."
            : "Select a bed from the board below before confirming or reserving."}
        </Notice>
      )}

      {whenMessage && <Notice>{whenMessage}</Notice>}

      {/* Refused because another stay was open, which has been discharged since. */}
      {stayRefused === "open" && (
        <Notice>
          Not admitted: the patient had another open stay when you confirmed. That stay has since
          been discharged. Pick a bed and confirm again.
        </Notice>
      )}

      {/* `group` is what lets the summary panel react to the chosen bed with no
          client JavaScript at all: see WARD_REVEAL above. */}
      <form action={admitPatient} className="group space-y-stack">
        <NoImplicitSubmit />
        <input type="hidden" name="encounterId" value={encounterId} />

        {/* ── Bed board picker ────────────────────────────────────────────────
            Radio inputs styled as tiles: the whole selection is plain HTML, so
            this page ships zero client JavaScript. */}
        <Panel
          title="Select a Bed"
          note={
            <span className="tnum">
              {vacantTotal} of {bedTotal} vacant
            </span>
          }
          actions={<PickerLegend />}
          bodyClassName="bg-surface-2 p-gutter-sm sm:p-gutter"
        >
          {heldBed && (
            <p className="mb-[16px] flex items-center gap-[8px] rounded-control border border-done-border bg-done-soft px-[12px] py-[8px] text-label font-medium text-done">
              <CalendarClock size={15} strokeWidth={2} aria-hidden className="shrink-0" />
              {heldBed.bedNumber} is reserved for this patient and is selected below.
            </p>
          )}
          {board.map((w, i) => (
            <WardPicker key={w.id} ward={w} mark={WARD_MARK[i]} encounterId={encounterId} />
          ))}
        </Panel>

        <div className="grid grid-cols-12 items-start gap-stack">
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
                {/* UI-B2-PREFILL: the type starts empty and is required, so the
                    clerk chooses it every time (docs/CONVENTIONS.md, Choices
                    start empty); "Planned" is no longer chosen for them.
                    Reserve Selected Bed stays formNoValidate, so a bed can
                    still be held before the type is known. */}
                <Field label="Admission Type" required span={4}>
                  <Select name="admissionType" defaultValue="" required>
                    <option value="" disabled>
                      Choose a type…
                    </option>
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

            {/* The action row: what confirming does on the left, the buttons on
                the right; they wrap under the words below 1024px. DOM order is
                behaviour: Reserve Selected Bed stays the first button. The way
                back to the requests is the header action. */}
            <div className="mt-section flex flex-col gap-[14px] border-t border-line pt-[18px] lg:flex-row lg:items-center lg:justify-between">
              <p className="max-w-[52ch] text-caption text-ink-3">
                Confirming opens the stay, marks the bed occupied on the board and moves the
                encounter to Admitted. Room rent bills each 24-hour period from the admitted-on
                time.
              </p>
              <div className="flex flex-wrap items-center gap-[8px] lg:shrink-0 lg:justify-end">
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
          <Panel className="col-span-12 xl:col-span-4" title="This Admission" bodyClassName="px-gutter py-[8px]">
            <RailList>
              <RailRow
                size="md"
                label="Advised By"
                value={
                  <>
                    {enc.consultantName}
                    <span className="mt-[2px] block text-caption font-normal text-ink-3">
                      {enc.consultantQualification}
                    </span>
                  </>
                }
              />
              <RailRow size="md" label="Department" value={enc.department} />
              <RailRow
                size="md"
                label="Payer"
                value={
                  cover ? (
                    <>
                      {cover.name}
                      <span className="mt-[2px] block text-caption font-normal text-ink-3">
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

              {/* The one thing on this panel that is not yet decided, and it
                  fills itself in from the radio above, with no JavaScript. */}
              <RailBlock size="md" label="Selected Bed">
                <div
                  className={cn(
                    "rounded-control border border-dashed border-line-2 bg-surface-3 px-[12px] py-[10px]",
                    PICKED_WELL
                  )}
                >
                  <p className={cn("text-label text-ink-3", HIDE_WHEN_PICKED)}>
                    No bed chosen yet. Pick one on the board above and its ward tariff appears here.
                  </p>
                  {board.map((w, i) =>
                    WARD_REVEAL[i] ? (
                      <div key={w.id} className={cn("hidden", WARD_REVEAL[i])}>
                        <div className="flex items-baseline justify-between gap-[8px]">
                          <span className="text-body font-semibold text-ink">{w.name}</span>
                          <span className="shrink-0 text-body font-semibold tnum text-ink">
                            {inr(w.dailyRate)}
                            <span className="font-normal text-ink-2">/day</span>
                          </span>
                        </div>
                        <p className="mt-[4px] text-label text-ink-2">{coverLine(w.dailyRate, cover)}</p>
                      </div>
                    ) : null
                  )}
                </div>
              </RailBlock>

              <RailBlock size="md" label="Where The Advance Goes">
                <span className="block text-label text-ink-3">
                  The advance is held against this stay and set off on the final bill at discharge:
                  room rent, consultations, investigations and pharmacy, less whatever the payer
                  bears.
                </span>
              </RailBlock>
            </RailList>
          </Panel>
        </div>
      </form>
    </>
  );
}

/**
 * A warning above the form (a refused confirmation, a time out of bounds): the
 * warn tone panel, on the wave's one notice metric (the surgery record's clash
 * alert and the Bed Board's admitted line use the same).
 */
function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-[20px] flex items-start gap-[12px] rounded-card border border-warn-border bg-warn-soft px-gutter-sm py-[14px] text-body-sm text-warn sm:px-gutter">
      <AlertTriangle size={16} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0" />
      <p className="min-w-0">{children}</p>
    </div>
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

/** A blocked tile's edges and ground, in its state's tone on the Bed Board. */
function blockedTile(b: BoardBed): string {
  return TILE_BLOCKED[BED_STATE_TONE[b.state]];
}

/**
 * One ward of the picker: its name and tariff, its meter and vacancy, then a
 * tile per bed. Test hook: a `<section>` whose `<h3>` names the ward.
 */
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
    <section className="mt-[16px] border-t border-line-2 pt-[14px] first:mt-0 first:border-t-0 first:pt-0">
      <div className="mb-[10px] flex flex-wrap items-center justify-between gap-x-[12px] gap-y-[6px]">
        <h3 className="flex items-baseline gap-[8px] text-body-sm font-semibold text-ink">
          {ward.name}
          <span className="text-label font-normal tnum text-ink-3">{inr(ward.dailyRate)}/day</span>
        </h3>
        <span className="flex items-center gap-[10px]">
          <OccupancyMeter
            occupied={ward.occupied}
            pending={countPending(ward.beds)}
            total={ward.total}
            className="w-[72px]"
          />
          <span className="text-label tnum text-ink-3">
            {ward.vacant} of {ward.total} vacant
          </span>
        </span>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-[6px]">
        {ward.beds.map((b) =>
          !allocatable(b, encounterId) ? (
            <div
              key={b.id}
              aria-disabled="true"
              title={`${b.bedNumber} · ${blockedLine(b)}`}
              style={b.occupant ? blockedHatch(BED_STATE_TONE[b.state]) : undefined}
              className={cn(
                // At least 56px: the border, the padding, the bed number and two whole lines of its state. A longer
                // state ("Maintenance: Deep cleaning after infection case" is three lines on a 128px tile) grows the
                // tile, and the row's other tiles stretch to match, so no word of it is cut.
                "flex min-h-[56px] cursor-not-allowed flex-col rounded-chip border border-l-[3px] py-[6px] pl-[10px] pr-[8px]",
                blockedTile(b)
              )}
            >
              <span
                className={cn(
                  "flex shrink-0 items-center gap-[4px] text-body-sm font-semibold leading-[16px] tnum",
                  b.occupant ? TONE_TEXT[BED_STATE_TONE[b.state]] : "text-ink-3"
                )}
              >
                {b.bedNumber}
                {/* A shape as well as a colour, as on the Bed Board: discharge pending is never told by amber alone. */}
                {b.state === "discharge_pending" && (
                  <LogOut size={11} strokeWidth={2.5} aria-hidden className="shrink-0" />
                )}
              </span>
              {/* 1px above and 1px below (not 2px above): an 11px line on 12px leading draws its descenders
                  1px under the line box, and the bottom pixel keeps them inside the line's own box. */}
              <span className="mt-px break-words pb-px text-micro leading-[12px] text-ink-3">
                {blockedLine(b)}
              </span>
            </div>
          ) : (
            <label key={b.id} className="relative flex flex-col">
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
                  // As tall as the row: a blocked tile beside it may grow to show its state in full.
                  "flex min-h-[56px] flex-1 cursor-pointer flex-col rounded-chip border border-l-[3px] py-[6px] pl-[10px] pr-[8px] text-ink shadow-card",
                  TILE_FREE,
                  "hover:bg-accent-soft hover:shadow-card-hover",
                  // Selected reads as a solid accent block across a 42-tile
                  // board: fill, halo and check, not a border change.
                  "peer-checked:border-accent peer-checked:bg-accent peer-checked:text-white",
                  "peer-checked:shadow-[0_0_0_2px_var(--color-accent-border),var(--shadow-pop)]",
                  "peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-focus"
                )}
              >
                <span className="shrink-0 text-body-sm font-semibold leading-[16px] tnum">{b.bedNumber}</span>
                <span className="mt-[4px] shrink-0 text-micro leading-[14px] tnum">{inr(ward.dailyRate)}/day</span>
              </span>
              {/* Both markers are siblings of the input, which is what lets
                  `peer-checked:` swap them without a line of script. */}
              <span
                aria-hidden
                className="pointer-events-none absolute right-[8px] top-[8px] h-[6px] w-[6px] rounded-full bg-ok peer-checked:hidden"
              />
              <Check
                aria-hidden
                size={13}
                strokeWidth={3.5}
                className="pointer-events-none absolute right-[6px] top-[6px] hidden text-white peer-checked:block"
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
  const swatch = "block h-[12px] w-[18px] shrink-0 rounded-[2px] border border-l-[3px]";
  return (
    <ul
      aria-label="Legend"
      className="flex flex-wrap items-center gap-x-[14px] gap-y-[4px] text-micro text-ink-3"
    >
      <li className="flex items-center gap-[6px]">
        <span aria-hidden className={cn(swatch, TILE_FREE)} />
        Vacant
      </li>
      <li className="flex items-center gap-[6px]">
        <span aria-hidden className={cn(swatch, "border-accent bg-accent")} />
        Selected
      </li>
      <li className="flex items-center gap-[6px]">
        <span aria-hidden style={blockedHatch("info")} className={cn(swatch, TILE_BLOCKED.info)} />
        Occupied
      </li>
      <li className="flex items-center gap-[6px]">
        <span aria-hidden style={blockedHatch("warn")} className={cn(swatch, TILE_BLOCKED.warn)} />
        <LogOut size={11} strokeWidth={2.5} aria-hidden className="-mx-[1px] shrink-0 text-warn" />
        {BED_STATE_LABEL.discharge_pending}
      </li>
      <li className="flex items-center gap-[6px]">
        <span aria-hidden className={cn(swatch, TILE_BLOCKED.neutral)} />
        Unavailable
      </li>
    </ul>
  );
}
