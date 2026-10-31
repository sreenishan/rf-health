import "server-only";
import { asc, desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { appUser, consentEvent, db, first, generalConsent, type GeneralConsent } from "@/lib/db";
import { effectiveStatus, type EffectiveStatus } from "@/lib/consents";

/**
 * Reads for the general consent screens: the patient record's Consents &
 * History tab, the consent's own screen and its printed form. Every caller
 * has checked the role first (canViewConsents / requirePageAccess); nothing
 * here decides access.
 */

const creator = alias(appUser, "consent_creator");
const attester = alias(appUser, "consent_attester");
const decider = alias(appUser, "consent_decider");
const revoker = alias(appUser, "consent_revoker");

export type GeneralConsentView = GeneralConsent & {
  effective: EffectiveStatus;
  createdByName: string | null;
  attestedByName: string | null;
  decidedByName: string | null;
  revokedByName: string | null;
  /** The newer consent that names this one in supersedes_id, if any. */
  successorId: number | null;
};

function base() {
  return db
    .select({
      row: generalConsent,
      createdByName: creator.name,
      attestedByName: attester.name,
      decidedByName: decider.name,
      revokedByName: revoker.name,
    })
    .from(generalConsent)
    .leftJoin(creator, eq(creator.id, generalConsent.createdBy))
    .leftJoin(attester, eq(attester.id, generalConsent.attestedBy))
    .leftJoin(decider, eq(decider.id, generalConsent.decidedBy))
    .leftJoin(revoker, eq(revoker.id, generalConsent.revokedBy));
}

type BaseRow = Awaited<ReturnType<typeof base>>[number];

function view(r: BaseRow, successors: Map<number, number>, now: Date): GeneralConsentView {
  return {
    ...r.row,
    effective: effectiveStatus(r.row, now),
    createdByName: r.createdByName,
    attestedByName: r.attestedByName,
    decidedByName: r.decidedByName,
    revokedByName: r.revokedByName,
    successorId: successors.get(r.row.id) ?? null,
  };
}

/** Every general consent of a patient, newest first. */
export async function generalConsentsOf(patientId: number, now: Date = new Date()): Promise<GeneralConsentView[]> {
  const rows = await base()
    .where(eq(generalConsent.patientId, patientId))
    .orderBy(desc(generalConsent.createdAt), desc(generalConsent.id));
  const successors = new Map<number, number>();
  for (const r of rows) if (r.row.supersedesId) successors.set(r.row.supersedesId, r.row.id);
  return rows.map((r) => view(r, successors, now));
}

/** One general consent, or undefined when no row has that id. */
export async function generalConsentById(id: number, now: Date = new Date()): Promise<GeneralConsentView | undefined> {
  const r = await base().where(eq(generalConsent.id, id)).then(first);
  if (!r) return undefined;
  const next = await db
    .select({ id: generalConsent.id })
    .from(generalConsent)
    .where(eq(generalConsent.supersedesId, id))
    .then(first);
  return view(r, new Map(next ? [[id, next.id]] : []), now);
}

export type ConsentEventView = {
  id: number;
  event: string;
  fromStatus: string | null;
  toStatus: string;
  reason: string | null;
  at: Date;
  byName: string | null;
};

/** A general consent's history, oldest first. */
export async function generalConsentEvents(id: number): Promise<ConsentEventView[]> {
  return db
    .select({
      id: consentEvent.id,
      event: consentEvent.event,
      fromStatus: consentEvent.fromStatus,
      toStatus: consentEvent.toStatus,
      reason: consentEvent.reason,
      at: consentEvent.at,
      byName: appUser.name,
    })
    .from(consentEvent)
    .leftJoin(appUser, eq(appUser.id, consentEvent.byUser))
    .where(eq(consentEvent.generalConsentId, id))
    .orderBy(asc(consentEvent.at), asc(consentEvent.id));
}
