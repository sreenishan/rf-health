/**
 * Billing derivation layer (§5.10 charge posting, §5.11 final bill).
 *
 * Pure data functions — no JSX, no mutations. Screens and server actions both
 * read from here so the unbilled list, the posting maths and the printed bill
 * can never disagree with one another.
 *
 * MONEY: every amount is a whole number of rupees (see schema.ts). All splitting
 * happens through `splitShare` / `splitRoomRent` in @/lib/money, which guarantee
 * payerShare + patientShare === amount exactly. Nothing here rounds on its own.
 */

import { and, asc, desc, eq, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import {
  db,
  admission,
  appUser,
  bed,
  bedOccupancy,
  billLine,
  billLineReversal,
  billPosting,
  consultant,
  encounter,
  encounterPayer,
  labOrder,
  patient,
  payer,
  prescription,
  receipt,
  refund,
  radiologyOrder,
  service,
  ward,
  type Admission,
  type BillLine,
  type Consultant,
  type Encounter,
  type Patient,
  type Payer,
  type Prescription,
  type Ward,
  billVoid, first } from "@/lib/db";
import { BILL_CATEGORIES, type EncounterStatus } from "@/lib/constants";
import { CLOSED_VISIT_STATUSES, isClosedVisit } from "@/lib/visit-closure";
import { formatBillNo } from "@/lib/numbering";
import { splitRoomRent, splitShare } from "@/lib/money";
import { blockRunning, roomRentBlocks } from "@/lib/room-rent";
import { balanceOf, DISCOUNT_CATEGORY } from "@/lib/payments";

/* ── Status handles ──────────────────────────────────────────────────────────
 * Annotated against EncounterStatus so a rename in @/lib/constants breaks the
 * build here rather than silently emptying a billing queue. */
const STATUS_CONSULTED: EncounterStatus = "consulted";
const STATUS_DISCHARGED: EncounterStatus = "discharged";
export const STATUS_BILLED: EncounterStatus = "billed";

export type BillCategory = (typeof BILL_CATEGORIES)[number];

/** Room rent is the one category whose split obeys the payer's room-rate cap. */
export const ROOM_RENT: BillCategory = "Room Rent";

/** The category a visit's consultation is charged under, posted or manual. */
const CONSULTATION: BillCategory = "Consultation";

/**
 * The posting form's confirmation that a visit consultation flagged as
 * possibly already charged (see `PendingCharges`) is a separate consultation
 * and is to be charged as well. Posted as "yes"; checked by `postCharge`.
 */
export const CONFIRM_SEPARATE_CONSULTATION = "confirmSeparateConsultation";

/** The chargeable sources the posting ledger tracks (see `bill_posting`). */
export type SourceKind = "consultation" | "lab" | "radiology" | "bed_day";

export type UnbilledItem = {
  sourceKind: SourceKind;
  /**
   * Unique within (encounter, sourceKind). Bed-days encode
   * `${first occupancy id of the stay}:${24-hour block index}` (see @/lib/room-rent).
   */
  sourceId: string;
  description: string;
  category: BillCategory;
  qty: number;
  rate: number;
  amount: number;
  /**
   * A room-rent block still running (`blockRunning` in @/lib/room-rent): the
   * stay is open and the block's 24 hours are not up, so a later move in it can
   * still change its ward. Listed and counted on the running bill at its ward
   * so far, but never posted (`postCharge`, `postAllCharges`) until it has
   * ended or the patient is discharged.
   */
  running?: boolean;
};

/**
 * A payer is always mapped through `encounter_payer`. This stands in only if a
 * demo encounter somehow reaches billing without one, so the screen still works
 * — a patient with no payer simply pays for everything themselves.
 */
const SELF_PAY: Payer = {
  id: 0,
  name: "Self-Pay (Cash)",
  type: "cash",
  copayPercent: 100,
  coveredRoomRate: 0,
};

export type BillingContext = {
  encounter: Encounter;
  patient: Patient;
  consultant: Consultant;
  payer: Payer;
  policyNo: string | null;
  admission: Admission | null;
  ward: Ward | null;
  bedNumber: string | null;
  /**
   * How many times the patient moved bed during the stay (GAP-005). With any,
   * room rent is charged block by block at each block's own ward (see
   * @/lib/room-rent), so `ward` (the bed now, or last) is not every day's ward.
   */
  bedMoves: number;
};

/* ────────────────────────────────────────────────────────────────────────────
 * Context
 * ──────────────────────────────────────────────────────────────────────────── */

/** Everything a billing screen needs about who is being billed and by whom. `reader`: a transaction to read inside it, else the database. */
export async function getBillingContext(encounterId: number, reader: Reader = db): Promise<BillingContext | null> {
  const [row] = await reader
      .select({ encounter, patient, consultant })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(encounter.id, encounterId))
      .limit(1);
  if (!row) return null;

  const [ep] = await reader
      .select({ payer, policyNo: encounterPayer.policyNo })
      .from(encounterPayer)
      .innerJoin(payer, eq(payer.id, encounterPayer.payerId))
      .where(eq(encounterPayer.encounterId, encounterId))
      .limit(1);

  const [adm] = await reader
      .select()
      .from(admission)
      .where(eq(admission.encounterId, encounterId))
      .orderBy(desc(admission.admittedAt))
      .limit(1);

  // The bed the patient currently holds (or held last), for the identity strip,
  // and from the stay's occupancies how often they moved bed.
  const stays = adm
    ? (await reader
              .select({ ward, bedNumber: bed.bedNumber })
              .from(bedOccupancy)
              .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
              .innerJoin(ward, eq(ward.id, bed.wardId))
              .where(eq(bedOccupancy.admissionId, adm.id))
              .orderBy(desc(bedOccupancy.fromTs), desc(bedOccupancy.id)))
    : [];
  const stay = stays[0];

  return {
    encounter: row.encounter,
    patient: row.patient,
    consultant: row.consultant,
    payer: ep?.payer ?? SELF_PAY,
    policyNo: ep?.policyNo ?? null,
    admission: adm ?? null,
    ward: stay?.ward ?? null,
    bedNumber: stay?.bedNumber ?? null,
    bedMoves: Math.max(0, stays.length - 1),
  };
}

/** "Private Room" / "General Ward (General)" — ward name plus its room type. */
export function wardLabel(w: Pick<Ward, "name" | "roomType">): string {
  return w.name === w.roomType ? `${w.name} Room` : `${w.name} (${w.roomType})`;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Guards
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The status a visit must have reached before its final bill can be raised:
 * a discharged inpatient, or an outpatient whose consultation is complete —
 * the same two states the billing worklist is built from.
 */
export function billableStatus(type: string): EncounterStatus | null {
  if (type === "ipd") return STATUS_DISCHARGED;
  if (type === "opd") return STATUS_CONSULTED;
  return null;
}

/**
 * Why the final bill cannot be generated yet, or null when it can. The server
 * action refuses with this sentence and the screen shows it in place of the
 * button, so the two can never disagree.
 *
 * `missingTariff` (from missingConsultationTariff): the visit's specialty has
 * no consultation tariff and no consultation line is on the bill, so its
 * consultation has not been charged. Refused rather than billed without it, or
 * at another specialty's rate. The sentence names both ways to charge it (a
 * manual Consultation line, or the tariff added and then posted) and asks for
 * one of them only, so the consultation is never charged twice.
 */
export function finalBillRefusal(
  enc: Pick<Encounter, "type" | "status" | "department">,
  unbilledCount: number,
  lineCount: number,
  missingTariff: string | null = null
): string | null {
  if (enc.status === STATUS_BILLED) return "This visit has already been billed.";
  if (enc.status !== billableStatus(enc.type)) {
    return enc.type === "ipd"
      ? "Discharge the patient before generating the final bill."
      : "Complete the consultation before generating the final bill.";
  }
  if (missingTariff) {
    return `No consultation tariff is set for ${enc.department}, so the consultation has not been charged. Either add it as a manual line in category Consultation, or have an administrator add the service "${missingTariff}" (category Consultation) in Masters, Services and then post it. Use one of the two, not both, so the consultation is charged once.`;
  }
  if (unbilledCount > 0) return "Post every outstanding charge before generating the final bill.";
  if (lineCount === 0) return "Post at least one charge to generate the bill.";
  return null;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The database or a transaction: anything that can run a select. */
type Reader = Pick<Tx, "select" | "selectDistinct">;

/**
 * Runs independent reads and returns their results in order: side by side on
 * the database's pool, one after another on a transaction, whose one
 * connection runs one query at a time.
 */
async function readAll<T extends readonly unknown[] | []>(
  reader: Reader,
  reads: { [K in keyof T]: () => PromiseLike<T[K]> }
): Promise<T> {
  if (reader === db) return (await Promise.all(reads.map((read) => read()))) as unknown as T;
  const out: unknown[] = [];
  for (const read of reads) out.push(await read());
  return out as unknown as T;
}

/**
 * Inside a transaction: lock the encounter row for the rest of it, provided the
 * visit is not yet billed. Returns false (and locks nothing) once it is billed.
 *
 * Every write that adds a charge takes this lock first, and generating the final
 * bill updates the same row, so the two serialise: a charge either commits before
 * the bill closes (and is on it) or sees `billed` and is refused. Two postings of
 * the same item on one encounter queue behind each other the same way, so the
 * second re-reads the ledger after the first has committed.
 *
 * A visit closed without a consultation (Entered in Error, Left Without Being
 * Seen) is refused the same way: nothing is charged, ordered or issued on it.
 * closeVisit holds this row lock while it closes, so a write queued behind it
 * re-reads the status and is refused.
 */
export async function lockUnbilledEncounter(tx: Tx, encounterId: number): Promise<boolean> {
  const [row] = await tx
      .select({ id: encounter.id })
      .from(encounter)
      .where(
        and(
          eq(encounter.id, encounterId),
          ne(encounter.status, STATUS_BILLED),
          notInArray(encounter.status, CLOSED_VISIT_STATUSES)
        )
      )
      .for("update");
  return !!row;
}

/**
 * `lockUnbilledEncounter`, saying why it refused: "ok" (the row is now locked),
 * "billed", or "closed" (closed without a consultation). The status is re-read
 * in the same transaction after the refusal, so the billing desk and the
 * pharmacy counter name the right reason (CLOSED_VISIT_NO_CHARGES for a closed
 * visit, never "the bill is final").
 */
export async function lockChargeableEncounter(tx: Tx, encounterId: number): Promise<"ok" | "billed" | "closed"> {
  if (await lockUnbilledEncounter(tx, encounterId)) return "ok";
  const [row] = await tx.select({ status: encounter.status }).from(encounter).where(eq(encounter.id, encounterId));
  return row && isClosedVisit(row.status) ? "closed" : "billed";
}

/**
 * Can a charge line on this visit be reversed now? Only while its final bill is
 * voided (GAP-010). Kept in the pure @/lib/bill-reversal so the pure specs can
 * check it.
 */
export { reversalOpen } from "@/lib/bill-reversal";

/**
 * SQL condition on `bill_line`: the line is a charge in force, neither reversed
 * nor itself a reversal entry (see `bill_line_reversal`). Sums never need it (a
 * reversal's negative amounts already net the line it reverses); it is for
 * questions about which charges stand, such as "is a consultation on the bill".
 * The table is named in full: in a single-table select drizzle drops table
 * names from columns, which would compare the subquery's own id.
 */
const LINE_IN_FORCE = sql`not exists (select 1 from "bill_line_reversal" blr where blr."bill_line_id" = "bill_line"."id" or blr."reversal_line_id" = "bill_line"."id")`;

/* ────────────────────────────────────────────────────────────────────────────
 * The unbilled diff
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * An encounter's chargeable items that have NOT yet been posted, in two parts.
 *
 * `outstanding`: what still has to be posted. The worklist, the dashboard's
 * value to post, the insurance desk's running bill and the final-bill check
 * all count exactly this.
 *
 * `possiblyCharged`: the visit consultation (derived from the
 * "<Department> Consultation" tariff) when the bill already carries a line in
 * category Consultation, manual or posted, in force (a reversed line and its
 * reversal entry charge nothing, see `bill_line_reversal`). That line may
 * already charge this visit's consultation (a manual line added while the
 * tariff was missing), or
 * be a separate one (a cross-consultation); only the billing user can tell.
 * Either way the visit consultation is treated as charged, the same way
 * `missingConsultationTariff` treats any Consultation line, so it is not
 * outstanding and does not hold up the final bill. It can still be posted, but
 * only with the billing user's explicit confirmation
 * (CONFIRM_SEPARATE_CONSULTATION, enforced by `postCharge`), so it is never
 * charged on top of a Consultation line by accident. An encounter with no
 * Consultation line has none, and its outstanding items are as they always were.
 */
export type PendingCharges = {
  outstanding: UnbilledItem[];
  possiblyCharged: UnbilledItem | null;
};

/**
 * Everything chargeable on this encounter that has NOT yet been posted and is
 * outstanding (see `PendingCharges`: a visit consultation that is possibly
 * already charged is left out).
 *
 * The diff is exact, not string-matched: every posted charge left a row in
 * `bill_posting` keyed by (sourceKind, sourceId), so an item disappears from
 * this list the moment it is posted and a clerk cannot post it twice.
 *
 * `reader`: a transaction to read inside it (generateFinalBill, behind the
 * encounter's row lock), else the database.
 */
export async function getUnbilledItems(
  encounterId: number,
  now: Date = new Date(),
  reader: Reader = db
): Promise<UnbilledItem[]> {
  return (await getPendingCharges(encounterId, now, reader)).outstanding;
}

/** `getUnbilledItems` for many encounters at once (see `getPendingChargesByEncounter`). */
export async function getUnbilledItemsByEncounter(
  encounterIds: number[],
  now: Date = new Date()
): Promise<Map<number, UnbilledItem[]>> {
  const pending = await getPendingChargesByEncounter(encounterIds, now);
  return new Map([...pending].map(([id, p]) => [id, p.outstanding]));
}

/** This encounter's charges not yet posted: the outstanding ones, and a possibly charged consultation. */
export async function getPendingCharges(
  encounterId: number,
  now: Date = new Date(),
  reader: Reader = db
): Promise<PendingCharges> {
  return (
    (await getPendingChargesByEncounter([encounterId], now, reader)).get(encounterId) ?? {
      outstanding: [],
      possiblyCharged: null,
    }
  );
}

/**
 * `getPendingCharges` for many encounters at once: the same derivation, with
 * each source table read once for all of them instead of once per encounter
 * (worklists used to run five or six queries per row). An encounter that does
 * not exist maps to nothing, as `getPendingCharges` returns no charges for it.
 */
export async function getPendingChargesByEncounter(
  encounterIds: number[],
  now: Date = new Date(),
  reader: Reader = db
): Promise<Map<number, PendingCharges>> {
  const out = new Map<number, PendingCharges>();
  const ids = [...new Set(encounterIds)];
  if (ids.length === 0) return out;

  const [postings, encs, allLabs, allStudies, allStays, consultationServices, consultationLines] = await readAll(reader, [
    () =>
      reader
        .select({ encounterId: billPosting.encounterId, k: billPosting.sourceKind, id: billPosting.sourceId })
        .from(billPosting)
        .where(inArray(billPosting.encounterId, ids)),
    () => reader.select().from(encounter).where(inArray(encounter.id, ids)),
    () => reader.select().from(labOrder).where(inArray(labOrder.encounterId, ids)).orderBy(asc(labOrder.id)),
    () =>
      reader
        .select()
        .from(radiologyOrder)
        .where(inArray(radiologyOrder.encounterId, ids))
        .orderBy(asc(radiologyOrder.id)),
    () => getStays(ids, reader),
    () => getConsultationServices(reader),
    // The encounters whose bill already carries a line in category Consultation
    // (one in force: a reversed line and its reversal entry charge nothing).
    () =>
      reader
        .selectDistinct({ encounterId: billLine.encounterId })
        .from(billLine)
        .where(and(inArray(billLine.encounterId, ids), eq(billLine.category, CONSULTATION), LINE_IN_FORCE)),
  ]);

  const postedOf = groupBy(postings, (p) => p.encounterId);
  const labsOf = groupBy(allLabs, (l) => l.encounterId);
  const studiesOf = groupBy(allStudies, (r) => r.encounterId);
  const staysOf = groupBy(allStays, (s) => s.encounterId);
  const withConsultationLine = new Set(consultationLines.map((l) => l.encounterId));

  for (const enc of encs) {
    out.set(
      enc.id,
      unbilledItemsOf(enc, {
        posted: new Set((postedOf.get(enc.id) ?? []).map((p) => `${p.k}:${p.id}`)),
        labs: labsOf.get(enc.id) ?? [],
        studies: studiesOf.get(enc.id) ?? [],
        stays: staysOf.get(enc.id) ?? [],
        consultationServices,
        consultationOnBill: withConsultationLine.has(enc.id),
        now,
      })
    );
  }
  return out;
}

/**
 * Inside a posting transaction, after `lockUnbilledEncounter`: does the bill
 * already carry a line in category Consultation (in force, not reversed)?
 * Adding a manual line and reversing one take the same lock, so a line added or
 * reversed a moment ago is seen here.
 */
export async function consultationLineOnBill(tx: Tx, encounterId: number): Promise<boolean> {
  const [row] = await tx
      .select({ id: billLine.id })
      .from(billLine)
      .where(and(eq(billLine.encounterId, encounterId), eq(billLine.category, CONSULTATION), LINE_IN_FORCE))
      .limit(1);
  return !!row;
}

/** Rows grouped by key, each group keeping the rows' original order. */
function groupBy<T, K>(rows: T[], key: (r: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>();
  for (const r of rows) {
    const bucket = m.get(key(r));
    if (bucket) bucket.push(r);
    else m.set(key(r), [r]);
  }
  return m;
}

/** The unbilled diff of one encounter, from its already-loaded sources. */
function unbilledItemsOf(
  enc: Encounter,
  src: {
    posted: Set<string>;
    labs: (typeof labOrder.$inferSelect)[];
    studies: (typeof radiologyOrder.$inferSelect)[];
    stays: Stay[];
    consultationServices: { name: string; rate: number }[];
    /** The bill already carries a line in category Consultation. */
    consultationOnBill: boolean;
    now: Date;
  }
): PendingCharges {
  const { posted, labs, studies, now } = src;
  const isPosted = (kind: SourceKind, id: string) => posted.has(`${kind}:${id}`);

  const items: UnbilledItem[] = [];
  let possiblyCharged: UnbilledItem | null = null;

  // ── Consultation ────────────────────────────────────────────────────────
  // One per encounter, priced from the service master row for its department.
  // With a Consultation line already on the bill it is possibly charged
  // already, so it is set aside rather than outstanding (see PendingCharges).
  const consultationSourceId = String(enc.id);
  if (!isPosted("consultation", consultationSourceId)) {
    const svc = consultationServiceFor(src.consultationServices, enc.department);
    if (svc) {
      const item: UnbilledItem = {
        sourceKind: "consultation",
        sourceId: consultationSourceId,
        description: svc.name,
        category: "Consultation",
        qty: 1,
        rate: svc.rate,
        amount: svc.rate,
      };
      if (src.consultationOnBill) possiblyCharged = item;
      else items.push(item);
    }
  }

  // ── Lab orders ──────────────────────────────────────────────────────────
  for (const l of labs) {
    if (isPosted("lab", String(l.id))) continue;
    items.push({
      sourceKind: "lab",
      sourceId: String(l.id),
      description: l.testName,
      category: "Laboratory",
      qty: 1,
      rate: l.rate,
      amount: l.rate,
    });
  }

  // ── Radiology studies ───────────────────────────────────────────────────
  // Billed from the moment they are ordered, as lab orders are, at the rate
  // copied onto the order when it was raised. (Billing only once performed let
  // a study ordered before the final bill and performed after it go unbilled.)
  // Imaging sits under Laboratory in the service master, so it is billed under
  // the same category.
  //
  // A consultant's imaging order (consultation screen or inpatient chart) is a
  // radiology order and nothing else, so it is charged here, once. Imaging
  // ordered by a consultant before that became a lab order, billed above, and
  // the radiology desk registered the same study as a radiology order to
  // perform and report it (the demo data carries such a pair for every imaging
  // lab order). So per study name, the lab orders already charge for that many
  // studies, and only radiology orders beyond them are charged here, less any
  // already posted:
  //   still to charge = radiology orders − lab orders − radiology already posted.
  const labCount = new Map<string, number>();
  for (const l of labs) labCount.set(l.testName, (labCount.get(l.testName) ?? 0) + 1);
  const byStudy = new Map<string, typeof studies>();
  for (const r of studies) byStudy.set(r.studyName, [...(byStudy.get(r.studyName) ?? []), r]);
  for (const [study, orders] of byStudy) {
    const unposted = orders.filter((r) => !isPosted("radiology", String(r.id)));
    const posted = orders.length - unposted.length;
    const toCharge = Math.max(0, orders.length - (labCount.get(study) ?? 0) - posted);
    for (const r of unposted.slice(0, toCharge)) {
      items.push({
        sourceKind: "radiology",
        sourceId: String(r.id),
        description: r.studyName,
        category: "Laboratory",
        qty: 1,
        rate: r.rate,
        amount: r.rate,
      });
    }
  }

  // ── Bed days ────────────────────────────────────────────────────────────
  // One line per 24-hour block of each stay, counted from admission, each at
  // the tariff of the ward the patient spent the most of that block in (owner
  // decision, GAP-005; see @/lib/room-rent). A bed move never adds a day.
  // Every block is keyed by the stay's first occupancy, which for a stay that
  // never moved is the id its days were always posted under; a block already
  // posted is skipped and never priced again. A block still running on an open
  // stay is listed at its ward so far and flagged, so it is not posted yet.
  for (const segments of groupBy(src.stays, (s) => s.admissionId).values()) {
    const dischargedAt = segments[0].dischargedAt;
    const openEnd = dischargedAt ?? now;
    for (const block of roomRentBlocks(segments, openEnd)) {
      if (isPosted("bed_day", block.sourceId)) continue;
      items.push({
        sourceKind: "bed_day",
        sourceId: block.sourceId,
        description: `Room Rent · ${wardLabel(block.ward)} · Day ${block.index + 1}`,
        category: ROOM_RENT,
        qty: 1,
        rate: block.ward.dailyRate,
        amount: block.ward.dailyRate,
        running: blockRunning(block, dischargedAt, now),
      });
    }
  }

  return { outstanding: items, possiblyCharged };
}

type Stay = {
  encounterId: number;
  admissionId: number;
  occupancyId: number;
  fromTs: Date;
  toTs: Date | null;
  dischargedAt: Date | null;
  bedNumber: string;
  ward: Ward;
};

/** Every bed occupancy on these encounters, oldest first, with its ward tariff. */
async function getStays(encounterIds: number[], reader: Reader = db): Promise<Stay[]> {
  return await reader
      .select({
        encounterId: admission.encounterId,
        admissionId: bedOccupancy.admissionId,
        occupancyId: bedOccupancy.id,
        fromTs: bedOccupancy.fromTs,
        toTs: bedOccupancy.toTs,
        dischargedAt: admission.dischargedAt,
        bedNumber: bed.bedNumber,
        ward,
      })
      .from(bedOccupancy)
      .innerJoin(admission, eq(admission.id, bedOccupancy.admissionId))
      .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .where(inArray(admission.encounterId, encounterIds))
      .orderBy(asc(bedOccupancy.fromTs), asc(bedOccupancy.id));
}

/** Every consultation row in the service master. */
async function getConsultationServices(reader: Reader = db): Promise<{ name: string; rate: number }[]> {
  return await reader
      .select({ name: service.name, rate: service.rate })
      .from(service)
      .where(eq(service.category, "Consultation"));
}

/**
 * The one service-master name a specialty's consultation is billed under:
 * "<Specialty> Consultation", e.g. "Orthopaedics Consultation".
 */
export function consultationServiceName(department: string): string {
  return `${department} Consultation`;
}

/**
 * Service-master row for a department's consultation. Exact name only, never a
 * prefix or partial match: administrators add specialties, and a prefix match
 * would bill a new "Obstetrics" visit at the "Obstetrics & Gynaecology
 * Consultation" rate. No such row: no consultation line is derived, and the
 * final bill is refused until the tariff exists (see missingConsultationTariff
 * and finalBillRefusal), so the gap is never billed silently.
 */
function consultationServiceFor(
  rows: { name: string; rate: number }[],
  department: string
): { name: string; rate: number } | null {
  return rows.find((r) => r.name === consultationServiceName(department)) ?? null;
}

/**
 * The consultation tariff this encounter needs and the service master lacks:
 * the exact service name to add, or null when its consultation is already
 * charged or a "<Specialty> Consultation" row exists. Charged means posted from
 * the tariff, or any line in category Consultation in force on the bill (not
 * reversed): a manual line is how a clerk charges the consultation of a
 * specialty with no tariff. The derivation reads a Consultation line the same
 * way (see `PendingCharges`): once the tariff is added, the visit consultation
 * it derives is possibly already charged and does not hold up the final bill.
 * `reader`: a transaction to read inside it, else the database.
 */
export async function missingConsultationTariff(
  enc: Pick<Encounter, "id" | "department">,
  reader: Reader = db
): Promise<string | null> {
  const posted = await reader
    .select({ id: billPosting.id })
    .from(billPosting)
    .where(and(eq(billPosting.encounterId, enc.id), eq(billPosting.sourceKind, "consultation")))
    .limit(1)
    .then(first);
  if (posted) return null;
  const charged = await reader
    .select({ id: billLine.id })
    .from(billLine)
    .where(and(eq(billLine.encounterId, enc.id), eq(billLine.category, CONSULTATION), LINE_IN_FORCE))
    .limit(1)
    .then(first);
  if (charged) return null;
  const name = consultationServiceName(enc.department);
  const tariff = await reader
    .select({ id: service.id })
    .from(service)
    .where(and(eq(service.category, CONSULTATION), eq(service.name, name)))
    .limit(1)
    .then(first);
  return tariff ? null : name;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Line maths
 * ──────────────────────────────────────────────────────────────────────────── */

export type LineShares = {
  amount: number;
  payerShare: number;
  patientShare: number;
  /** Patient-borne room-rent excess above the payer's covered rate, if any. */
  differential: number;
};

/**
 * Split one charge between payer and patient.
 *
 * Ordinary lines use the payer's copay. Room rent uses `splitRoomRent`, which
 * caps the payer at `coveredRoomRate` and hands the excess to the patient as a
 * differential. Shares are computed per unit and the patient absorbs the
 * remainder, so payerShare + patientShare === amount for every qty.
 */
export function computeLineShares(
  category: string,
  qty: number,
  rate: number,
  p: Pick<Payer, "copayPercent" | "coveredRoomRate">
): LineShares {
  const amount = rate * qty;

  if (category === ROOM_RENT) {
    const per = splitRoomRent(rate, p.copayPercent, p.coveredRoomRate);
    const payerShare = per.payerShare * qty;
    return {
      amount,
      payerShare,
      patientShare: amount - payerShare,
      differential: roomDifferentialPerDay(rate, p) * qty,
    };
  }

  const { payerShare } = splitShare(amount, p.copayPercent);
  return { amount, payerShare, patientShare: amount - payerShare, differential: 0 };
}

/**
 * Per-day room-rent excess the patient bears: the ward's daily rate less the
 * rate the payer covers. A payer that covers no room rate at all (cash) has no
 * "differential" — the patient simply pays the whole room rent — so it reads 0.
 */
export function roomDifferentialPerDay(
  rate: number,
  p: Pick<Payer, "coveredRoomRate">
): number {
  if (p.coveredRoomRate <= 0) return 0;
  return Math.max(0, rate - p.coveredRoomRate);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Posted lines and bill summary
 * ──────────────────────────────────────────────────────────────────────────── */

/** Every line on this encounter's bill, oldest first. `reader`: a transaction to read inside it, else the database. */
export async function getPostedLines(encounterId: number, reader: Reader = db): Promise<BillLine[]> {
  return await reader
      .select()
      .from(billLine)
      .where(eq(billLine.encounterId, encounterId))
      .orderBy(asc(billLine.id));
}

/**
 * One reversal on a bill (GAP-010): the line reversed, the negative entry that
 * reverses it, why, who and when.
 */
export type LineReversal = {
  /** The line reversed. */
  lineId: number;
  /** The negative entry written for it. */
  reversalLineId: number;
  reason: string;
  note: string | null;
  reversedAt: Date;
  /** Who reversed it; null when the login is unknown. */
  by: string | null;
};

/** Every reversal on this encounter's bill, oldest first. `reader`: a transaction to read inside it, else the database. */
export async function getLineReversals(encounterId: number, reader: Reader = db): Promise<LineReversal[]> {
  return await reader
      .select({
        lineId: billLineReversal.billLineId,
        reversalLineId: billLineReversal.reversalLineId,
        reason: billLineReversal.reason,
        note: billLineReversal.note,
        reversedAt: billLineReversal.reversedAt,
        by: appUser.name,
      })
      .from(billLineReversal)
      .leftJoin(appUser, eq(appUser.id, billLineReversal.reversedBy))
      .where(eq(billLineReversal.encounterId, encounterId))
      .orderBy(asc(billLineReversal.id));
}

/**
 * The reversals of a bill, looked up by line: `reversed` by the id of the line
 * reversed, `reversing` by the id of the reversal entry. A line in neither is a
 * charge in force.
 */
export function reversalsByLine(reversals: LineReversal[]): {
  reversed: Map<number, LineReversal>;
  reversing: Map<number, LineReversal>;
} {
  return {
    reversed: new Map(reversals.map((r) => [r.lineId, r])),
    reversing: new Map(reversals.map((r) => [r.reversalLineId, r])),
  };
}

export type BillSummary = {
  /**
   * Every line on the bill, a reversed line and its reversal entry included:
   * both stay on the bill, and the entry's negative amounts net the line.
   */
  lines: BillLine[];
  /** The bill's reversals (see `reversalsByLine`). */
  reversals: LineReversal[];
  /** Sum of every posted line amount, net of reversals. */
  gross: number;
  /** What the payer covers across all lines. */
  payerTotal: number;
  /**
   * What the patient owes before the advance and receipts are adjusted: the
   * patient share of the charges, net of discounts (a discount is a negative
   * line in category Discount, so the sum already nets it).
   */
  patientTotal: number;
  /** Part of `patientTotal` that is room rent above the payer's covered rate. */
  roomDifferential: number;
  /** The discounts on the bill (the Discount lines' patient share, as a positive figure). */
  discounts: number;
  /** The advance typed at admission, for a stay admitted before receipts existed (0 otherwise). */
  advance: number;
  /** Receipts received on the visit and not cancelled (deposits and payments). */
  received: number;
  /** Refunds paid on the visit. */
  refunded: number;
  /**
   * patientTotal − advance − received + refunded (`balanceOf` in
   * @/lib/payments): due when positive, credit when negative.
   */
  balance: number;
  payer: Payer;
  /** When billing was completed — the newest posted line, else today. */
  billDate: Date;
};

/**
 * The bill's figures, summed over every line. A reversal entry carries the
 * reversed line's qty, amount and shares negated (at the same rate), so every
 * sum nets the two: the gross, both shares, and the room differential, which is
 * worked per day at the line's rate times its (negative) qty.
 */
export async function getBillSummary(encounterId: number, reader: Reader = db): Promise<BillSummary> {
  // Side by side on the pool; in turn inside a transaction (the seed, during the one-transaction reset).
  const [lines, reversals] = await readAll<[BillLine[], LineReversal[]]>(reader, [
    () => getPostedLines(encounterId, reader),
    () => getLineReversals(encounterId, reader),
  ]);
  const ctx = await getBillingContext(encounterId, reader);
  const p = ctx?.payer ?? SELF_PAY;
  const money = (await paymentTotals([encounterId], reader)).get(encounterId) ?? NO_MONEY;

  let gross = 0;
  let payerTotal = 0;
  let patientTotal = 0;
  let roomDifferential = 0;
  let discounts = 0;

  for (const l of lines) {
    gross += l.amount;
    payerTotal += l.payerShare;
    patientTotal += l.patientShare;
    if (l.category === ROOM_RENT) roomDifferential += roomDifferentialPerDay(l.rate, p) * l.qty;
    if (l.category === DISCOUNT_CATEGORY) discounts -= l.patientShare;
  }

  const advance = ctx?.admission?.advanceAmount ?? 0;

  return {
    lines,
    reversals,
    gross,
    payerTotal,
    patientTotal,
    roomDifferential,
    discounts,
    advance,
    received: money.received,
    refunded: money.refunded,
    balance: balanceOf({ patientTotal, advance, ...money }),
    payer: p,
    billDate: lines.length ? lines[lines.length - 1].createdAt : new Date(),
  };
}

/** A bill summary's figures without the lines themselves (or their reversals, or the room differential). */
export type BillTotals = Omit<BillSummary, "lines" | "reversals" | "roomDifferential">;

/**
 * `getBillSummary`'s figures for many encounters at once, in three grouped
 * queries rather than five per encounter. Each figure is computed exactly as
 * the summary computes it, so a worklist row and the printed bill agree:
 * sums of the posted lines, reversal entries included (so net of reversals);
 * the bill date is the `created_at` of the last
 * posted line (highest id), else now; the payer comes through
 * `encounter_payer` (self-pay when none); the advance is the latest
 * admission's. Every requested encounter is in the map.
 */
export async function getBillTotals(encounterIds: number[]): Promise<Map<number, BillTotals>> {
  const out = new Map<number, BillTotals>();
  const ids = [...new Set(encounterIds)];
  if (ids.length === 0) return out;

  const [sums, payers, stays, moneyOf] = await Promise.all([
    db
      .select({
        encounterId: billLine.encounterId,
        gross: sql<number>`coalesce(sum(${billLine.amount}), 0)::int`,
        payerTotal: sql<number>`coalesce(sum(${billLine.payerShare}), 0)::int`,
        patientTotal: sql<number>`coalesce(sum(${billLine.patientShare}), 0)::int`,
        discounts: sql<number>`coalesce(-sum(${billLine.patientShare}) filter (where ${billLine.category} = ${DISCOUNT_CATEGORY}), 0)::int`,
        lastLineAt: sql`(array_agg(${billLine.createdAt} order by ${billLine.id} desc))[1]`.mapWith(
          billLine.createdAt
        ),
      })
      .from(billLine)
      .where(inArray(billLine.encounterId, ids))
      .groupBy(billLine.encounterId),
    db
      .select({ encounterId: encounterPayer.encounterId, payer })
      .from(encounterPayer)
      .innerJoin(payer, eq(payer.id, encounterPayer.payerId))
      .where(inArray(encounterPayer.encounterId, ids))
      .orderBy(asc(encounterPayer.id)),
    db
      .select({ encounterId: admission.encounterId, advance: admission.advanceAmount })
      .from(admission)
      .where(inArray(admission.encounterId, ids))
      .orderBy(asc(admission.admittedAt), asc(admission.id)),
    paymentTotals(ids),
  ]);

  const sumOf = new Map(sums.map((s) => [s.encounterId, s]));
  const payerOf = new Map<number, Payer>();
  for (const r of payers) if (!payerOf.has(r.encounterId)) payerOf.set(r.encounterId, r.payer);
  const advanceOf = new Map<number, number>();
  for (const s of stays) advanceOf.set(s.encounterId, s.advance); // latest admission wins

  const now = new Date();
  for (const id of ids) {
    const s = sumOf.get(id);
    const patientTotal = Number(s?.patientTotal ?? 0);
    const advance = advanceOf.get(id) ?? 0;
    const money = moneyOf.get(id) ?? NO_MONEY;
    out.set(id, {
      gross: Number(s?.gross ?? 0),
      payerTotal: Number(s?.payerTotal ?? 0),
      patientTotal,
      discounts: Number(s?.discounts ?? 0),
      advance,
      received: money.received,
      refunded: money.refunded,
      balance: balanceOf({ patientTotal, advance, ...money }),
      payer: payerOf.get(id) ?? SELF_PAY,
      billDate: s?.lastLineAt ?? now,
    });
  }
  return out;
}

/** Money on a visit with no receipt and no refund. */
const NO_MONEY = { received: 0, refunded: 0 } as const;

/**
 * Receipts received and not cancelled, and refunds paid, per visit: two
 * grouped reads for any number of visits. A visit with neither is not in the
 * map (read it as NO_MONEY). `reader`: a transaction to read inside it (the
 * payment actions, behind the visit's row lock), else the database.
 */
export async function paymentTotals(
  encounterIds: number[],
  reader: Reader = db
): Promise<Map<number, { received: number; refunded: number }>> {
  const out = new Map<number, { received: number; refunded: number }>();
  const ids = [...new Set(encounterIds)];
  if (ids.length === 0) return out;
  const [received, refunded] = await readAll(reader, [
    () =>
      reader
        .select({ encounterId: receipt.encounterId, total: sql<number>`coalesce(sum(${receipt.amount}), 0)::int` })
        .from(receipt)
        .where(and(inArray(receipt.encounterId, ids), isNull(receipt.cancelledAt)))
        .groupBy(receipt.encounterId),
    () =>
      reader
        .select({ encounterId: refund.encounterId, total: sql<number>`coalesce(sum(${refund.amount}), 0)::int` })
        .from(refund)
        .where(inArray(refund.encounterId, ids))
        .groupBy(refund.encounterId),
  ]);
  for (const r of received) out.set(r.encounterId, { received: Number(r.total), refunded: 0 });
  for (const r of refunded) out.set(r.encounterId, { received: out.get(r.encounterId)?.received ?? 0, refunded: Number(r.total) });
  return out;
}

export type BillGroup = {
  category: string;
  lines: BillLine[];
  amount: number;
  payerShare: number;
  patientShare: number;
};

/** Posted lines grouped for the printed bill, in BILL_CATEGORIES order. */
export function groupLinesByCategory(lines: BillLine[]): BillGroup[] {
  const order = (c: string) => {
    const i = (BILL_CATEGORIES as readonly string[]).indexOf(c);
    return i === -1 ? BILL_CATEGORIES.length : i;
  };
  const byCategory = new Map<string, BillLine[]>();
  for (const l of lines) {
    const bucket = byCategory.get(l.category);
    if (bucket) bucket.push(l);
    else byCategory.set(l.category, [l]);
  }
  return [...byCategory.entries()]
    .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))
    .map(([category, groupLines]) => ({
      category,
      lines: groupLines,
      amount: groupLines.reduce((n, l) => n + l.amount, 0),
      payerShare: groupLines.reduce((n, l) => n + l.payerShare, 0),
      patientShare: groupLines.reduce((n, l) => n + l.patientShare, 0),
    }));
}

/**
 * Prescriptions raised on this encounter. Shown on the billing screen as
 * read-only clinical reference — pharmacy is dispensed and charged separately,
 * never billed off this list.
 */
export async function getEncounterPrescriptions(encounterId: number): Promise<Prescription[]> {
  return await db
      .select()
      .from(prescription)
      .where(eq(prescription.encounterId, encounterId))
      .orderBy(asc(prescription.id));
}

/* ────────────────────────────────────────────────────────────────────────────
 * Worklists
 * ──────────────────────────────────────────────────────────────────────────── */

export type BillableEncounter = {
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  type: string;
  status: string;
  department: string;
  consultantName: string;
  /** Discharge date for an inpatient, visit date for an outpatient. */
  closedAt: Date;
  payerName: string;
  unbilledCount: number;
  /** Sum of the unbilled items' amounts. */
  unbilledAmount: number;
  postedTotal: number;
};

/**
 * Encounters ready to bill: discharged inpatients and consulted outpatients.
 *
 * Oldest waiting first (owner decision D-49 A, 19 Oct 2026; UI-40): a visit
 * waits for its bill from the moment it became billable, which is the
 * worklist's Closed date (`closedAt` below: the discharge for an inpatient,
 * the visit for an outpatient). Ties keep the order the visits were created in.
 */
export async function getBillableEncounters(): Promise<BillableEncounter[]> {
  const rows = await db
      .select({
        encounterId: encounter.id,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        type: encounter.type,
        status: encounter.status,
        department: encounter.department,
        startedAt: encounter.startedAt,
        consultantName: consultant.name,
        payerName: payer.name,
        dischargedAt: admission.dischargedAt,
      })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .leftJoin(encounterPayer, eq(encounterPayer.encounterId, encounter.id))
      .leftJoin(payer, eq(payer.id, encounterPayer.payerId))
      .leftJoin(admission, eq(admission.encounterId, encounter.id))
      .where(
        or(
          and(eq(encounter.type, "ipd"), eq(encounter.status, STATUS_DISCHARGED)),
          and(eq(encounter.type, "opd"), eq(encounter.status, STATUS_CONSULTED))
        )
      )
      .orderBy(asc(sql`coalesce(${admission.dischargedAt}, ${encounter.startedAt})`), asc(encounter.id));

  const [totals, unbilledOf] = await Promise.all([
    postedTotals(),
    getUnbilledItemsByEncounter(rows.map((r) => r.encounterId)),
  ]);

  return rows.map((r) => {
      const unbilled = unbilledOf.get(r.encounterId) ?? [];
      return {
        encounterId: r.encounterId,
        patientId: r.patientId,
        patientName: r.patientName,
        uhid: r.uhid,
        type: r.type,
        status: r.status,
        department: r.department,
        consultantName: r.consultantName,
        closedAt: r.dischargedAt ?? r.startedAt,
        payerName: r.payerName ?? SELF_PAY.name,
        unbilledCount: unbilled.length,
        unbilledAmount: unbilled.reduce((n, i) => n + i.amount, 0),
        postedTotal: totals.get(r.encounterId) ?? 0,
      };
    });
}

export type BilledEncounter = {
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  type: string;
  /** The bill number, as `billNo` gives it. */
  billNo: string;
  billDate: Date;
  payerName: string;
  gross: number;
  patientShare: number;
  balance: number;
};

/** Every encounter that has reached `billed` — the browsable bill history, newest bill date first (owner, 30 Nov 2026). */
export async function getBilledEncounters(): Promise<BilledEncounter[]> {
  const rows = await db
      .select({
        encounterId: encounter.id,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        type: encounter.type,
        startedAt: encounter.startedAt,
      })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(eq(encounter.status, STATUS_BILLED))
      .orderBy(desc(encounter.startedAt), desc(encounter.id));

  // Grouped reads for every bill rather than a bill summary per row.
  const ids = rows.map((r) => r.encounterId);
  const [totalsOf, numbers] = await Promise.all([getBillTotals(ids), billNos(ids)]);

  // The list shows the bill date, so it is ordered by it (newest first, then the later visit).
  return rows.map((r) => {
      const s = totalsOf.get(r.encounterId)!;
      return {
        encounterId: r.encounterId,
        patientId: r.patientId,
        patientName: r.patientName,
        uhid: r.uhid,
        type: r.type,
        billNo: numbers.get(r.encounterId)!,
        billDate: s.billDate,
        payerName: s.payer.name,
        gross: s.gross,
        patientShare: s.patientTotal,
        balance: s.balance,
      };
    })
    .sort((a, b) => b.billDate.getTime() - a.billDate.getTime() || b.encounterId - a.encounterId);
}

async function postedTotals(): Promise<Map<number, number>> {
  const rows = await db
      .select({
        encounterId: billLine.encounterId,
        total: sql<number>`coalesce(sum(${billLine.amount}), 0)::int`,
      })
      .from(billLine)
      .groupBy(billLine.encounterId);
  return new Map(rows.map((r) => [r.encounterId, Number(r.total)]));
}

/* ────────────────────────────────────────────────────────────────────────────
 * Document helpers
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * RFH/B/2026/00042 — mirrors the UHID pattern so the two read as one series.
 * A bill reissued after a void carries its revision: RFH/B/2026/00042-R1.
 *
 * The year is the IST year of the visit's started_at (formatBillNo), which
 * never changes, so the number is the same on every render and a reissue in a
 * later year keeps the visit's year. Never today's year.
 */
export async function billNo(encounterId: number): Promise<string> {
  const row = (await billNumberFacts([encounterId]))[0];
  if (!row) throw new Error(`billNo: no encounter ${encounterId}`);
  return formatBillNo(row.id, row.startedAt, row.voids);
}

/** `billNo` for many encounters, in one read of their start and their void count. */
export async function billNos(encounterIds: number[]): Promise<Map<number, string>> {
  const rows = await billNumberFacts([...new Set(encounterIds)]);
  return new Map(rows.map((r) => [r.id, formatBillNo(r.id, r.startedAt, r.voids)]));
}

/** How many final bills on this visit were voided (bill_void rows). */
export async function voidCount(encounterId: number): Promise<number> {
  const row = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(billVoid)
    .where(eq(billVoid.encounterId, encounterId))
    .then(first);
  return Number(row?.n ?? 0);
}

/** What a bill number is made of: the visit's start and how many bills on it were voided. */
async function billNumberFacts(ids: number[]): Promise<{ id: number; startedAt: Date; voids: number }[]> {
  if (ids.length === 0) return [];
  const rows = await db
      .select({
        id: encounter.id,
        startedAt: encounter.startedAt,
        // Spelled out with an alias: in a single-table select drizzle drops table
        // names from columns, which would compare bill_void with itself.
        voids: sql<number>`(select count(*) from "bill_void" bv where bv."encounter_id" = "encounter"."id")::int`,
      })
      .from(encounter)
      .where(inArray(encounter.id, ids));
  return rows.map((r) => ({ id: r.id, startedAt: r.startedAt, voids: Number(r.voids) }));
}

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen",
  "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below100(n: number): string {
  if (n < 20) return ONES[n];
  const t = TENS[Math.floor(n / 10)];
  const o = ONES[n % 10];
  return o ? `${t} ${o}` : t;
}

function below1000(n: number): string {
  if (n < 100) return below100(n);
  const h = `${ONES[Math.floor(n / 100)]} Hundred`;
  const rest = n % 100;
  return rest ? `${h} ${below100(rest)}` : h;
}

/**
 * Indian-convention amount in words for the printed bill, e.g.
 * `amountInWords(42300)` → "Rupees Forty Two Thousand Three Hundred Only".
 * Groups by crore / lakh / thousand, never by million.
 */
export function amountInWords(amount: number): string {
  const n = Math.abs(Math.round(amount));
  if (n === 0) return "Rupees Zero Only";

  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1_000);
  const rest = n % 1_000;

  const parts: string[] = [];
  if (crore) parts.push(`${below1000(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rest) parts.push(below1000(rest));

  const sign = amount < 0 ? "Minus " : "";
  return `${sign}Rupees ${parts.join(" ")} Only`;
}

// No quick-issue list (GAP-063, owner decision D-16 A): the billing screen's
// quick-issue chips posted fixed prices that differed from the drug master
// (Ceftriaxone 185 against 95) and moved no stock, so they were removed. A
// pharmacy charge is a typed Add Charge line or comes from dispensing.
