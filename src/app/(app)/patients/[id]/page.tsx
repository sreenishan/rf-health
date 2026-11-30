import Link from "next/link";
import { notFound } from "next/navigation";
import {
  BedDouble,
  CalendarCheck,
  CalendarPlus,
  ClipboardList,
  ClipboardPlus,
  FileSignature,
  FileText,
  FlaskConical,
  History,
  House,
  PencilLine,
  Pill,
  Printer,
  Receipt,
  ScanLine,
  Scissors,
  Stethoscope,
  TriangleAlert,
} from "lucide-react";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  admission,
  appUser,
  appointment,
  bed,
  bedOccupancy,
  consultant,
  db,
  dischargeSummary,
  encounter,
  patient,
  prescription,
  ward, first } from "@/lib/db";
import { AllergyItems, BloodGroupChip, NIL_KNOWN, NOT_RECORDED } from "@/components/allergy-status";
import { allergySummaryOf } from "@/lib/patient-allergies";
import type { AllergySummary } from "@/lib/allergy-list";
import { ENCOUNTER_STATUS_ORDER, LAB_ORDER_STATUS, RADIOLOGY_STATUS, type EncounterStatus } from "@/lib/constants";
import { OpenConsultationLink } from "@/components/open-consultation-link";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canSeeClinicalFlags, canSeeConsentTab, canSeeRecordClinical, canSeeRecordHistory, canViewConsents, consentTabSections } from "@/lib/access";
import { generalConsentsOf, procedureConsentsOf, reportDeliveryOf, valuablesOf } from "@/app/(app)/consents/_lib/queries";
import { GeneralConsentSection, ProcedureConsentSection, ReportDeliverySection, ValuablesSection } from "@/app/(app)/consents/_lib/ui";
import { allergiesOf, medicationsOf } from "@/app/(app)/consents/_lib/history";
import { AllergySection, MedicationSection } from "@/app/(app)/consents/_lib/history-ui";
import { canAct } from "@/lib/action-roles";
import { auditEntries } from "@/lib/audit";
import { registrationConsent, type ConsentOnRecord } from "@/lib/consent";
import { AADHAAR_NOT_RECORDED, AADHAAR_NOT_RECORDED_CASUALTY } from "@/lib/aadhaar";
import { maskedAadhaarOf, registeredAtCasualtyWithoutAadhaar } from "@/lib/patient-identity";
import { AadhaarReveal } from "@/components/aadhaar-reveal";
import { AuditTrail } from "@/components/audit-trail";
import { CurrentTabInView } from "@/components/current-tab-in-view";
import { PatientHeader } from "@/components/patient-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { CardLink, TextLink } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { RailBlock, RailList, RailRow } from "@/components/ui/rail-list";
import { TabNav } from "@/components/ui/tab-nav";
import { TONE_SOFT, type StatusTone } from "@/components/ui/tone";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { Badge, StatusBadge, type Tone } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn, fmtDate, fmtDateTime, fmtTime, SEX_LABEL } from "@/lib/utils";
import { dayOfStay } from "@/lib/money";
import { LAB_STAGE_TONE, amendmentsFor, patientLabRows } from "../../lab/_lib/queries";
import { matchImagingLabOrders } from "../../lab/_lib/analytes";
import { IMAGING_LAB_ORDER_STAGE, labStageWording, radiologyStageWording } from "@/lib/investigation-stage";
import { CRITICAL_ROW, CriticalMark } from "../../lab/_lib/ui";
import { ipNo, opNo } from "../../doctor/_lib/notes";
import { billNos } from "@/lib/billing";
import { addendaFor, radiologyRows } from "../../radiology/_lib/queries";
import { AddendaList, AmendedBadge, OriginalValue } from "@/components/result-corrections";
import { followUpsForPatient } from "@/lib/follow-up";
import { APPOINTMENT_STATUS } from "@/lib/constants";
import { APPOINTMENT_TONE } from "@/lib/scheduling";
import { FollowUpHistoryTable } from "../../follow-ups/_lib/follow-up-ui";
import { patientSurgeries, plannableSurgeons } from "../../surgeries/_lib/queries";
import { PatientSurgeries } from "../../surgeries/_lib/ui";
import { isClosedVisit } from "@/lib/visit-closure";
import { VisitClosureLine } from "@/components/visit-closure";
import { consultantsOfRecord, stayMovements, type StayMovement } from "@/lib/stay-movements";
import { StayMovementsList } from "@/components/stay-transfers";
import { parseId } from "@/lib/ids";
import { DateTimeUnits, HeldName } from "@/components/nowrap-units";
import { STACK_560, STACK_660 } from "@/components/ui/stacked-table";

export const dynamic = "force-dynamic";

/**
 * The patient record, laid out like an EMR: the identity banner, then tabs.
 *
 *   Overview        where the patient is right now, recent visits, and the
 *                   registration / flags / visit summary a clerk is asked for
 *   Visits          every encounter, OPD and inpatient, a closed one with its
 *                   closure (reason, who, when)
 *   Prescriptions   everything prescribed, across visits
 *   Investigations  lab and imaging orders, their stage, and the report; an
 *                   amended lab result with its values in force and as first
 *                   released, a radiology report's addenda beneath it
 *   Follow-ups      reviews consultants asked for, and how each was kept
 *   Surgeries       every surgery planned, scheduled, completed or cancelled
 *   Consents & History
 *                   the allergy list and medication history (Phase 5;
 *                   pharmacy is shown these two only), the general consent,
 *                   the procedure consents, the
 *                   valuables declarations and the report delivery
 *                   consents (Phase 7), with their history (OD-12; only to the
 *                   roles consentTabSections shows a section, in @/lib/access)
 *   Documents       every printable document that exists for this patient
 *   History         every correction made to this patient's records
 *
 * The tab lives in `?tab=`, rendered on the server like every other screen, so
 * a tab can be linked to and the back button works.
 *
 * Look (Wave 2): the banner is the page's title (its name is the h1, UI-25)
 * and the header's breadcrumb is the only one; the tabs are the shared
 * underline tabs (ui/tab-nav, focus-inset for UI-09); the side rail's facts
 * are the shared rail list (ui/rail-list); figures are on the shared scale
 * (ui/stat). Every panel keeps its title, so tests find it by its heading.
 */

const TABS = [
  { key: "overview", label: "Overview", icon: ClipboardList },
  { key: "visits", label: "Visits", icon: Stethoscope },
  { key: "prescriptions", label: "Prescriptions", icon: Pill },
  { key: "investigations", label: "Investigations", icon: FlaskConical },
  { key: "follow-ups", label: "Follow-ups", icon: CalendarCheck },
  { key: "surgeries", label: "Surgeries", icon: Scissors },
  { key: "consents", label: "Consents & History", icon: FileSignature },
  { key: "documents", label: "Documents", icon: FileText },
  { key: "history", label: "History", icon: History },
] as const;
type TabKey = (typeof TABS)[number]["key"];

/** The clinical tabs: not shown to the billing desk (stage 2, RECORD_CLINICAL_TAB_ROLES). */
const CLINICAL_TABS: ReadonlySet<TabKey> = new Set<TabKey>(["prescriptions", "investigations", "follow-ups", "surgeries"]);

/**
 * The tabs a role is shown (OD-12): Consents & History only to a role with a
 * section on it (consentTabSections); History, the record's corrections, not
 * to the lab, radiology, billing or insurance desks (OD-12b,
 * RECORD_HISTORY_ROLES); Prescriptions, Investigations, Follow-ups and
 * Surgeries not to the billing desk (need-to-know stage 2, owner 13 Nov 2026,
 * RECORD_CLINICAL_TAB_ROLES). A tab a role is not shown is never rendered for
 * it either: ?tab= naming it opens the Overview, and its data is not read.
 */
function tabsFor(role: string): readonly (typeof TABS)[number][] {
  return TABS.filter(
    (t) =>
      (t.key !== "consents" || canSeeConsentTab(role)) &&
      (t.key !== "history" || canSeeRecordHistory(role)) &&
      (!CLINICAL_TABS.has(t.key) || canSeeRecordClinical(role))
  );
}

/** Audit entities about consents: left out of the History tab for a role that may not view consents. */
const CONSENT_ENTITIES = new Set(["general_consent", "procedure_consent", "valuables_declaration", "report_delivery_consent"]);

const RADIOLOGY_TONE: Record<string, Tone> = { ordered: "neutral", performed: "info", reported: "ok" };

/** The side rail's panel body: its rail list sits on the panel's gutters. */
const RAIL_BODY = "px-gutter-sm py-[4px] sm:px-gutter";

/** A Visit Summary count cell: 14px sides (18px elsewhere) and a label that never wraps ("OUT-PATIENT"). */
const VISIT_COUNT_CELL = "justify-between px-[14px] sm:px-[14px] [&_.microlabel]:whitespace-nowrap";

export default async function PatientProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const me = await requirePageAccess();
  const { id } = await params;
  const { tab: rawTab } = await searchParams;
  const patientId = parseId(id);
  if (!patientId) notFound();
  const tabs = tabsFor(me.role);
  const tab: TabKey = tabs.some((t) => t.key === rawTab) ? (rawTab as TabKey) : "overview";
  // Stage 2 (owner, 13 Nov 2026): the billing desk is not shown the clinical
  // tabs, a visit's closure note, the allergies or the blood group, and none of
  // it is read for it.
  const clinical = canSeeRecordClinical(me.role);
  const flags = canSeeClinicalFlags(me.role);

  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();

  // ── Everything the tabs need, read once ─────────────────────────────────
  const encounters = (await db
      .select({
        id: encounter.id,
        type: encounter.type,
        department: encounter.department,
        startedAt: encounter.startedAt,
        endedAt: encounter.endedAt,
        status: encounter.status,
        consultantId: encounter.consultantId,
        consultantName: consultant.name,
        closedReason: encounter.closedReason,
        closedNote: encounter.closedNote,
        closedAt: encounter.closedAt,
        closedByName: appUser.name,
      })
      .from(encounter)
      .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
      .leftJoin(appUser, eq(appUser.id, encounter.closedBy))
      .where(eq(encounter.patientId, p.id))
      .orderBy(desc(encounter.startedAt), desc(encounter.id))
  ).map((e) => (clinical ? e : { ...e, closedNote: null }));
  const encIds = encounters.map((e) => e.id);
  const encById = new Map(encounters.map((e) => [e.id, e]));

  const stays = encIds.length
    ? (await db.select().from(admission).where(inArray(admission.encounterId, encIds)))
    : [];
  const stayByEnc = new Map(stays.map((a) => [a.encounterId, a]));
  const movementsByStay: Map<number, StayMovement[]> =
    tab === "visits" ? await stayMovements(stays.map((s) => s.id)) : new Map();
  // Appointments booked before they were retired (17 Nov 2026, hospital feedback
  // step 2): read only, on the Visits tab. Nothing books one any more.
  const appointmentsOnRecord =
    tab === "visits"
      ? await db
          .select({
            id: appointment.id,
            slotAt: appointment.slotAt,
            status: appointment.status,
            department: appointment.department,
            reason: appointment.reason,
            cancelReason: appointment.cancelReason,
            consultantName: consultant.name,
          })
          .from(appointment)
          .innerJoin(consultant, eq(consultant.id, appointment.consultantId))
          .where(eq(appointment.patientId, p.id))
          .orderBy(desc(appointment.slotAt), desc(appointment.id))
      : [];

  // Where an admitted patient is lying right now.
  const openStay = stays.find((a) => !a.dischargedAt);
  const currentBed = openStay
    ? (await db
              .select({ bedId: bed.id, bedNumber: bed.bedNumber, wardName: ward.name })
              .from(bedOccupancy)
              .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
              .innerJoin(ward, eq(ward.id, bed.wardId))
              .where(and(eq(bedOccupancy.admissionId, openStay.id), isNull(bedOccupancy.toTs))).then(first))
    : undefined;

  const rx = clinical && encIds.length
    ? (await db
              .select()
              .from(prescription)
              .where(inArray(prescription.encounterId, encIds))
              .orderBy(desc(prescription.orderedAt), desc(prescription.id)))
    : [];

  // Only this patient's orders are read (1.2e), once (L6), and none for the billing desk. A lab order whose
  // test is an imaging study (raised before imaging went to Radiology) is the same study as the radiology
  // order the desk registered for it, matched per visit and study as the order pad matches them, and is
  // shown there; one with no radiology order is on no worklist, so it is listed with the lab ones,
  // labelled, so nothing is hidden (1.2c).
  const newestFirst = (a: { order: { id: number; orderedAt: Date } }, b: { order: { id: number; orderedAt: Date } }) =>
    b.order.orderedAt.getTime() - a.order.orderedAt.getTime() || b.order.id - a.order.id;
  const [labRead, imaging] = clinical
    ? await Promise.all([patientLabRows(p.id), radiologyRows({ patientId: p.id })])
    : [{ lab: [], imaging: [] }, []];
  // Both lists are read oldest first, as the matching needs.
  const imagingInLab = [...new Set(labRead.imaging.map((l) => l.order.encounterId))].flatMap(
    (encId) =>
      matchImagingLabOrders(
        labRead.imaging.filter((l) => l.order.encounterId === encId).map((l) => ({ testName: l.order.testName, row: l })),
        imaging.filter((r) => r.encounter.id === encId).map((r) => ({ studyName: r.order.studyName }))
      ).unmatched.map((u) => u.row)
  );
  const labs = [...labRead.lab, ...imagingInLab].sort(newestFirst);
  const imagingAsLab = new Set(imagingInLab.map((l) => l.order.id));
  imaging.sort(newestFirst);
  // Corrections after the fact (GAP-008): amended lab values, report addenda.
  const [amended, addenda] = await Promise.all([
    amendmentsFor(labs.filter((l) => l.order.amendedAt).map((l) => l.order.id)),
    addendaFor(imaging.filter((r) => r.report).map((r) => r.order.id)),
  ]);
  // Each order and each medicine names the consultant treating when it was
  // ordered, as its printed document does (GAP-005), not whoever treats the
  // patient now.
  const consultantAt: Awaited<ReturnType<typeof consultantsOfRecord>> =
    tab === "investigations"
      ? await consultantsOfRecord([...labs.map((l) => l.encounter), ...imaging.map((r) => r.encounter)])
      : tab === "prescriptions"
        ? await consultantsOfRecord(encounters)
        : () => undefined;

  // Printable documents: only ones whose print page will actually render. A
  // title names the visit, never a consultant: each document names its own,
  // as of its own time (the prescription as of its note, GAP-005).
  // Each row shows its time and its document number (UI-12), and a final bill
  // also opens the bill's own screen for a role that may open billing. A bill
  // is listed only to a role that may print it (D-10: billing, insurance, the
  // administrator).
  type Doc = {
    key: string;
    kind: string;
    title: string;
    at: Date;
    href: string;
    icon: typeof FileText;
    number?: string;
    openHref?: string;
  };
  const docs: Doc[] = [];
  const printsBills = canAccess(me.role, "/print/bill/0");
  const billNumbers =
    tab === "documents" && printsBills
      ? await billNos(encounters.filter((e) => e.status === "billed").map((e) => e.id))
      : new Map<number, string>();
  // Stays whose discharge summary is signed (0023; hospital feedback step 3):
  // it prints from then on, before the discharge too, so the ward keeps it on
  // the record. A stay discharged before 0023 prints its note as before.
  const signedSummaryAt =
    tab === "documents" && stays.length
      ? new Map(
          (
            await db
              .select({ admissionId: dischargeSummary.admissionId, signedAt: dischargeSummary.signedAt })
              .from(dischargeSummary)
              .where(and(inArray(dischargeSummary.admissionId, stays.map((s) => s.id)), ne(dischargeSummary.status, "draft")))
          ).map((r) => [r.admissionId, r.signedAt])
        )
      : new Map<number, Date | null>();
  for (const e of encounters) {
    const stay = stayByEnc.get(e.id);
    const visit = `${e.department} · ${e.type.toUpperCase()}`;
    if (e.status === "billed" && printsBills) {
      docs.push({
        key: `bill-${e.id}`,
        kind: "Final Bill",
        title: visit,
        at: e.endedAt ?? e.startedAt,
        href: `/print/bill/${e.id}`,
        icon: Receipt,
        number: billNumbers.get(e.id),
        openHref: canAccess(me.role, `/billing/${e.id}`) ? `/billing/${e.id}` : undefined,
      });
    }
    const summarySignedAt = stay ? signedSummaryAt.get(stay.id) : undefined;
    if (stay && (stay.dischargedAt || summarySignedAt)) {
      docs.push({ key: `ds-${e.id}`, kind: "Discharge Summary", title: visit, at: stay.dischargedAt ?? summarySignedAt ?? stay.admittedAt, href: `/print/discharge-summary/${e.id}`, icon: BedDouble, number: ipNo(stay.id, stay.admittedAt) });
    }
    // The live inpatient summary of a stay still open (step 3): assembled from the chart when printed.
    if (stay && !stay.dischargedAt) {
      docs.push({ key: `ipd-${e.id}`, kind: "Inpatient Summary", title: `${visit} · live`, at: new Date(), href: `/print/ipd-summary/${stay.id}`, icon: FileText, number: ipNo(stay.id, stay.admittedAt) });
    }
    const firstRx = rx.find((r) => r.encounterId === e.id);
    if (firstRx) {
      docs.push({ key: `rx-${e.id}`, kind: "Prescription", title: visit, at: firstRx.orderedAt, href: `/print/prescription/${e.id}`, icon: Pill, number: opNo(e.id, e.startedAt) });
    }
  }
  for (const l of labs.filter((l) => l.stage === "validated")) {
    docs.push({ key: `lab-${l.order.id}`, kind: "Lab Report", title: `${l.order.testName}${l.order.amendedAt ? " · Amended" : ""}`, at: l.validatedAt ?? l.order.orderedAt, href: `/print/lab-report/${l.order.id}`, icon: FlaskConical, number: l.sample?.sampleNo });
  }
  for (const r of imaging.filter((r) => r.report)) {
    docs.push({ key: `rad-${r.order.id}`, kind: "Imaging Report", title: `${r.order.studyName}${addenda.has(r.order.id) ? " · with addendum" : ""}`, at: r.report!.reportedAt, href: `/print/radiology-report/${r.order.id}`, icon: ScanLine });
  }
  docs.sort((a, b) => b.at.getTime() - a.at.getTime() || b.key.localeCompare(a.key));
  // Only documents the role may print (stage 2: the billing desk prints bills, never a clinical document).
  const printable = docs.filter((d) => canAccess(me.role, d.href));
  docs.length = 0;
  docs.push(...printable);
  const anyOpenBill = docs.some((d) => d.openHref);

  // History (OD-12b): read only for a role shown the tab; a role that may not
  // view consents (pharmacy) is not shown their entries either.
  const history = canSeeRecordHistory(me.role)
    ? (await auditEntries({ patientId: p.id })).filter((h) => canViewConsents(me.role) || !CONSENT_ENTITIES.has(h.entity))
    : [];
  const consent = tab === "overview" ? await registrationConsent(p.id) : null;
  // The Aadhaar number, masked (XXXX XXXX 1234): the only form any screen shows
  // it in. The full number only through the administrator's audited reveal.
  const aadhaarMasked = tab === "overview" ? await maskedAadhaarOf(p.id) : null;
  const aadhaarCasualty = tab === "overview" && !aadhaarMasked ? await registeredAtCasualtyWithoutAadhaar(p.id) : false;
  const followUps = clinical ? await followUpsForPatient(p.id) : [];
  // Every role reaches this record, so each control is offered only to the
  // roles that can open its screen or run its action.
  const canEdit = canAccess(me.role, `/patients/${p.id}/edit`);
  const canBook = canAct(me.role, "bookOpdVisit") && canAccess(me.role, `/patients/${p.id}/book-opd`);
  const canConsult = canAccess(me.role, "/doctor/consult/0");
  // The administrator opens the consultation read-only: its link says "View visit" (UI-11).
  const consultWrites = canAct(me.role, "saveConsultationNote");
  // The OPD Queue offers Open Consultation on the same check (doctor/page.tsx, D-36).
  const opensConsultation = canAct(me.role, "openConsultation");
  const canOpenBeds = canAccess(me.role, "/beds/0");
  const surgeries = clinical ? await patientSurgeries(p.id) : [];
  // Planning also needs a consultant in a specialty that performs surgery
  // (Masters, Specialties); with none, nobody is offered "Plan Surgery".
  const canPlanSurgery =
    canAct(me.role, "planSurgery") && canAccess(me.role, "/surgeries/new") && (await plannableSurgeons()).length > 0;
  const canOpenSurgeries = canAccess(me.role, "/surgeries");
  // Consents & History (OD-12): read only for a role shown the section, and only on that tab.
  const consentSections = consentTabSections(me.role);
  const generalConsents = tab === "consents" && consentSections.generalConsent ? await generalConsentsOf(p.id) : [];
  const procedureConsents = tab === "consents" && consentSections.procedureConsent ? await procedureConsentsOf(p.id) : [];
  const valuables = tab === "consents" && consentSections.valuables ? await valuablesOf(p.id) : [];
  const reportDeliveries = tab === "consents" && consentSections.reportDelivery ? await reportDeliveryOf(p.id) : [];
  // Phase 5: the allergy list (with the registration text, labelled) and the medication history.
  const allergyRows = tab === "consents" && consentSections.allergies ? await allergiesOf(p.id) : [];
  const allergyMerged = (tab === "consents" && consentSections.allergies) || (tab === "overview" && flags) ? await allergySummaryOf(p) : null;
  const medications = tab === "consents" && consentSections.medications ? await medicationsOf(p.id) : [];
  const canAddAllergy = canAct(me.role, "addAllergy") && canAccess(me.role, `/patients/${p.id}/allergies/new`);

  const counts: Record<TabKey, number | null> = {
    overview: null,
    visits: encounters.length,
    prescriptions: rx.length,
    investigations: labs.length + imaging.length,
    "follow-ups": followUps.length,
    surgeries: surgeries.length,
    consents: null,
    documents: docs.length,
    history: history.length,
  };

  const bookOpd = canBook ? (
    <Link href={`/patients/${p.id}/book-opd`} className={buttonVariants({ size: "md" })}>
      <CalendarPlus size={15} strokeWidth={2} aria-hidden />
      Book OPD Visit
    </Link>
  ) : null;
  // The next step from an empty tab or from Right Now: everything on it starts
  // with a visit. Offered only to roles that can book one. Secondary, so the
  // banner's Book OPD Visit stays the screen's one primary (D-50, UI-49).
  const emptyAction = canBook ? (
    <Link href={`/patients/${p.id}/book-opd`} className={buttonVariants({ variant: "secondary" })}>
      <CalendarPlus size={14} strokeWidth={2} aria-hidden />
      Book OPD Visit
    </Link>
  ) : undefined;
  const headerActions = (
    <>
      {canEdit && (
        <Link href={`/patients/${p.id}/edit`} className={buttonVariants({ variant: "secondary", size: "md" })}>
          <PencilLine size={15} strokeWidth={2} aria-hidden />
          Edit Details
        </Link>
      )}
      {bookOpd}
      {canPlanSurgery && (
        <Link href={`/surgeries/new?patientId=${p.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
          <ClipboardPlus size={15} strokeWidth={2} aria-hidden />
          Plan Surgery
        </Link>
      )}
      {/* The patient's bills, for the billing desk and the administrator (1.3; /billing/patient/<id>). */}
      {canAccess(me.role, `/billing/patient/${p.id}`) && (
        <Link href={`/billing/patient/${p.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
          <Receipt size={15} strokeWidth={2} aria-hidden />
          Bills &amp; Payments
        </Link>
      )}
    </>
  );

  return (
    <>
      {/* No page breadcrumb: the app header's is the one (Patients, by the
          longest-prefix match), and the banner names the patient as the h1. */}
      <PatientHeader patient={p} linkToProfile={false} nameAs="h1" right={headerActions} />

      {/* ── Tabs ─────────────────────────────────────────────────────────── */}
      {/* All eight fit on one row from 1280 (UI-09): compact tabs, counts as
          small pills, icons only from 2xl. Narrower, the strip wraps to a
          second row rather than hiding tabs; should it ever have to scroll,
          the current tab is scrolled into view. The pressed tab shows a small
          spinner while its view loads. */}
      <TabNav
        label="Patient record"
        data-record-tabs
        density="compact"
        wrap
        pendingIndicator
        items={tabs.map((t) => ({
          href: t.key === "overview" ? `/patients/${p.id}` : `/patients/${p.id}?tab=${t.key}`,
          label: t.label,
          icon: t.icon,
          current: tab === t.key,
          count: counts[t.key],
        }))}
      >
        <CurrentTabInView current={tab} />
      </TabNav>

      {tab === "overview" && (
        <Overview
          p={p}
          encounters={encounters}
          openStay={openStay}
          currentBed={currentBed}
          bookAction={emptyAction}
          canConsult={canConsult}
          consultWrites={consultWrites}
          opensConsultation={opensConsultation}
          canOpenBeds={canOpenBeds}
          canEdit={canEdit}
          consent={consent}
          aadhaar={{ masked: aadhaarMasked, casualty: aadhaarCasualty, canReveal: canAct(me.role, "revealAadhaar") }}
          allergySummary={allergyMerged}
        />
      )}

      {tab === "visits" && (
        <Panel title="All Visits" bodyClassName="p-0">
          {encounters.length === 0 ? (
            <EmptyState
              icon={<Stethoscope strokeWidth={1.5} />}
              title="No visits on record"
              message={`${p.name} is registered but has not been seen yet. Book an OPD visit to place them in today's queue.`}
              action={emptyAction}
            />
          ) : (
            <VisitsTable
              encounters={encounters}
              stayByEnc={stayByEnc}
              canConsult={canConsult}
              consultWrites={consultWrites}
            />
          )}
        </Panel>
      )}

      {/* Every inpatient stay's bed moves and consultant changes (GAP-005). */}
      {tab === "visits" && stays.length > 0 && (
        <Panel
          title="Bed Moves and Consultant Changes"
          note="During inpatient stays, newest first"
          className="mt-stack"
          bodyClassName="p-0"
        >
          {[...stays]
            .sort((a, b) => b.admittedAt.getTime() - a.admittedAt.getTime() || b.id - a.id)
            .map((s) => (
              <div key={s.id} className="border-t border-line first:border-t-0" data-stay-history={s.id}>
                {/* The stay's band: its dates and department, on the raised neutral ground. */}
                <p className="flex items-center gap-[8px] border-b border-line bg-surface-3 px-gutter-sm py-[8px] text-label font-medium text-ink-2 sm:px-gutter">
                  <BedDouble size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
                  <span className="min-w-0 tnum">
                    Stay of {fmtDate(s.admittedAt)}
                    {s.dischargedAt ? ` to ${fmtDate(s.dischargedAt)}` : ", ongoing"}
                    {encById.get(s.encounterId) && ` · ${encById.get(s.encounterId)!.department}`}
                  </span>
                </p>
                <StayMovementsList
                  movements={movementsByStay.get(s.id) ?? []}
                  empty="No bed moves or consultant changes during this stay."
                />
              </div>
            ))}
        </Panel>
      )}

      {/* Old appointments (booked before 17 Nov 2026): read only, kept with the record. */}
      {tab === "visits" && appointmentsOnRecord.length > 0 && (
        <Panel
          title="Appointments on Record"
          note="Booked before appointments were retired, newest first"
          className="mt-stack"
          bodyClassName="p-0"
        >
          <ul className="divide-y divide-line" data-appointments-on-record={appointmentsOnRecord.length}>
            {appointmentsOnRecord.map((a) => (
              <li
                key={a.id}
                data-appointment={a.id}
                className="flex flex-col gap-[4px] px-gutter-sm py-[10px] sm:flex-row sm:items-start sm:gap-[14px] sm:px-gutter"
              >
                <span className="shrink-0 text-label font-medium tnum text-ink-2 sm:w-[180px]">{fmtDateTime(a.slotAt)}</span>
                <span className="min-w-0 flex-1 text-body text-ink">
                  {a.consultantName}
                  <span className="text-ink-3"> · {a.department}</span>
                  {a.reason && <span className="block text-label text-ink-3">{a.reason}</span>}
                  {a.cancelReason && <span className="block text-label text-ink-3">Cancelled: {a.cancelReason}</span>}
                </span>
                <Badge tone={APPOINTMENT_TONE[a.status as keyof typeof APPOINTMENT_TONE] ?? "neutral"} dot>
                  {APPOINTMENT_STATUS[a.status as keyof typeof APPOINTMENT_STATUS] ?? a.status}
                </Badge>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {tab === "prescriptions" && (
        <Panel title="Prescriptions" note="Across all visits, newest first" bodyClassName="p-0">
          {rx.length === 0 ? (
            <EmptyState
              icon={<Pill strokeWidth={1.5} />}
              title="Nothing prescribed yet"
              message="Medicines a consultant prescribes during a visit appear here, with the visit they belong to."
              action={emptyAction}
            />
          ) : (
            // Stacked records below 660px of card (STACK_660), so a phone never scrolls it sideways; a table on a
            // tablet and on the 1024 window with the labelled rail kept open.
            <div className="@container">
              <Table role="table" className={STACK_660.table}>
                <THead role="rowgroup" className={STACK_660.head}>
                  <tr role="row">
                    <TH role="columnheader">Drug</TH>
                    <TH role="columnheader">Dose</TH>
                    <TH role="columnheader">Frequency</TH>
                    <TH role="columnheader">Duration</TH>
                    <TH role="columnheader" numeric>
                      Qty
                    </TH>
                    <TH role="columnheader">Prescribed</TH>
                    <TH role="columnheader">Visit</TH>
                  </tr>
                </THead>
                <TBody role="rowgroup" className={STACK_660.body}>
                  {rx.map((r) => {
                    const e = encById.get(r.encounterId);
                    const S = STACK_660;
                    return (
                      <TR key={r.id} role="row" className={S.row}>
                        <td role="cell" className={cn(S.cell, S.full, "font-semibold")}>
                          {r.drugName}
                        </td>
                        <td role="cell" data-label="Dose" className={cn(S.cell, S.labelled, "text-ink-2")}>
                          {r.dose}
                        </td>
                        <td role="cell" data-label="Frequency" className={cn(S.cell, S.labelled, "text-ink-2")}>
                          {r.frequency}
                        </td>
                        <td role="cell" data-label="Duration" className={cn(S.cell, S.labelled, "text-ink-2")}>
                          {r.duration}
                        </td>
                        <td
                          role="cell"
                          data-label="Qty"
                          className={cn(S.cell, S.labelled, "font-medium tnum tabular-nums @min-[660px]:text-right")}
                        >
                          {r.quantity}
                        </td>
                        <td role="cell" data-label="Prescribed" className={cn(S.cell, S.labelled, "whitespace-nowrap text-body-sm tnum text-ink-2")}>
                          {fmtDate(r.orderedAt)}
                        </td>
                        <td role="cell" data-label="Visit" className={cn(S.cell, S.labelled, "text-body-sm text-ink-3")}>
                          {/* Two units that wrap between words, so a long department or name never widens the table. */}
                          {e ? (
                            <>
                              <span>{e.department} ·</span>{" "}
                              <span>{(consultantAt(e, r.orderedAt) ?? { name: e.consultantName }).name}</span>
                            </>
                          ) : (
                            "–"
                          )}
                        </td>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </div>
          )}
        </Panel>
      )}

      {tab === "investigations" && (
        <div className="flex flex-col gap-stack">
          <Panel title="Laboratory" note={`${labs.length} ordered`} bodyClassName="p-0">
            {labs.length === 0 ? (
              <EmptyState icon={<FlaskConical strokeWidth={1.5} />} title="No lab tests ordered" message="Tests a consultant orders appear here as they move from sample to released report." action={emptyAction} />
            ) : (
              // A table from 660px of card (STACK_660: a 768 tablet and the 1024 window with the rail kept open too), stacked
              // records on a phone, so the stage and View report never go behind a sideways scroll. The report sits under
              // the findings ("Findings / Report", Batch 8), so the table needs about 550px on 8px sides (the hotfix measured
              // 675px on 12px sides with its own Report column).
              <div className="@container">
              <Table role="table" className={STACK_660.table}>
                <THead role="rowgroup" className={STACK_660.head}>
                  <tr role="row">
                    <TH role="columnheader" className="min-w-[120px]">
                      Test
                    </TH>
                    <TH role="columnheader">Ordered</TH>
                    <TH role="columnheader">Consultant</TH>
                    <TH role="columnheader">Stage</TH>
                    <TH role="columnheader" className="whitespace-normal">
                      <span className="whitespace-nowrap">Findings /</span> Report
                    </TH>
                  </tr>
                </THead>
                <TBody role="rowgroup" className={STACK_660.body}>
                  {labs.map((l) => (
                    <TR
                      key={l.order.id}
                      role="row"
                      data-lab-order={l.order.id}
                      // A critical flag only once the report is released: before it, no value, count or flag (no interim results).
                      data-critical-row={(l.stage === "validated" && l.flags.critical > 0) || undefined}
                      className={cn(STACK_660.row, l.stage === "validated" && l.flags.critical > 0 && cn(CRITICAL_ROW, STACK_660.critical))}
                    >
                      {/* A name longer than its column breaks inside a word rather than widening the table. */}
                      <td role="cell" className={cn(STACK_660.cell, STACK_660.full, "font-semibold wrap-anywhere")}>
                        {l.order.testName}
                        {imagingAsLab.has(l.order.id) && (
                          <span data-imaging-as-lab className="mt-[2px] block text-caption font-normal text-ink-3">
                            Imaging study ordered as a lab test (on no worklist)
                          </span>
                        )}
                      </td>
                      <td
                        role="cell"
                        data-label="Ordered"
                        className={cn(STACK_660.cell, STACK_660.labelled, "text-body-sm tnum text-ink-2 @min-[860px]:whitespace-nowrap")}
                      >
                        <DateTimeUnits at={l.order.orderedAt} />
                        {l.orderedByName && (
                          <span data-ordered-by className="mt-[2px] block whitespace-normal text-caption text-ink-3">
                            Ordered by {l.orderedByName}
                          </span>
                        )}
                      </td>
                      {/* The consultant treating when it was ordered, as the report's Referring Consultant names. */}
                      <td role="cell" data-label="Consultant" className={cn(STACK_660.cell, STACK_660.labelled, "text-ink-2")}>
                        {(consultantAt(l.encounter, l.order.orderedAt) ?? l.consultant).name}
                      </td>
                      <td role="cell" data-label="Stage" className={cn(STACK_660.cell, STACK_660.labelled)}>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={LAB_STAGE_TONE[l.stage]} dot>
                            {LAB_ORDER_STATUS[l.stage]}
                          </Badge>
                          {l.order.amendedAt && <AmendedBadge />}
                        </span>
                      </td>
                      <td
                        role="cell"
                        data-label="Findings / Report"
                        className={cn(STACK_660.cell, STACK_660.full, STACK_660.labelled, "text-body-sm")}
                      >
                        {/* No value and no count before release (owner, 13 Nov 2026: no interim results). */}
                        {l.stage !== "validated" ? null : l.resultCount === 0 ? (
                          <span className="whitespace-nowrap text-ink-3">Awaiting results</span>
                        ) : l.abnormalCount > 0 ? (
                          // Red only for a critical value (UI-04); out of range is warn.
                          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                            {l.flags.critical > 0 && <CriticalMark count={l.flags.critical} />}
                            <span data-out-of-range className="font-medium text-warn">
                              {l.abnormalCount} of {l.resultCount} outside range
                            </span>
                          </span>
                        ) : (
                          <span className="text-ok">All {l.resultCount} within range</span>
                        )}
                        {amended.get(l.order.id)?.map((v) => (
                          <span key={v.resultId} data-amended-value className="mt-[4px] block text-label text-ink">
                            {v.analyte}: <span className="font-semibold">{v.value}{v.unit ? ` ${v.unit}` : ""}</span>
                            <OriginalValue original={v.original} unit={v.unit} wrap={!v.unit} />
                          </span>
                        ))}
                        {l.order.amendedAt && (
                          <span className="mt-[2px] block text-caption text-ink-3">Amended {fmtDateTime(l.order.amendedAt)}</span>
                        )}
                        {/* The report, on the findings' last line; before release, where the order stands (1.2d). */}
                        <span className={cn("block", l.stage === "validated" && "mt-[4px]")}>
                          {l.stage === "validated" ? (
                            <TextLink href={`/print/lab-report/${l.order.id}`} className="whitespace-nowrap">
                              View report
                            </TextLink>
                          ) : (
                            // An unregistered imaging lab order has no lab stage to speak of: it is waiting for Radiology.
                            <span data-investigation-stage={imagingAsLab.has(l.order.id) ? "unregistered" : l.stage} className="text-ink-3">
                              {imagingAsLab.has(l.order.id) ? IMAGING_LAB_ORDER_STAGE : labStageWording(l.stage)}
                            </span>
                          )}
                        </span>
                      </td>
                    </TR>
                  ))}
                </TBody>
              </Table>
              </div>
            )}
          </Panel>

          <Panel title="Imaging" note={`${imaging.length} ordered`} bodyClassName="p-0">
            {imaging.length === 0 ? (
              <EmptyState icon={<ScanLine strokeWidth={1.5} />} title="No imaging ordered" message="X-rays, ultrasound, CT, MRI, ECG and echo studies appear here with their report." action={emptyAction} />
            ) : (
              // As Laboratory: a table from 660px of card (STACK_660), stacked records on a phone, so the stage and View
              // report never go behind a sideways scroll. The report sits under the impression ("Impression / Report",
              // Batch 8), so the table needs about 600px on 8px sides (the hotfix measured 730px on 12px sides with its own
              // Report column).
              <div className="@container">
              <Table role="table" className={STACK_660.table}>
                <THead role="rowgroup" className={STACK_660.head}>
                  <tr role="row">
                    <TH role="columnheader" className="min-w-[120px]">
                      Study
                    </TH>
                    <TH role="columnheader">Modality</TH>
                    <TH role="columnheader">Ordered</TH>
                    <TH role="columnheader">Consultant</TH>
                    <TH role="columnheader">Stage</TH>
                    <TH role="columnheader" className="whitespace-normal">
                      <span className="whitespace-nowrap">Impression /</span> Report
                    </TH>
                  </tr>
                </THead>
                <TBody role="rowgroup" className={STACK_660.body}>
                  {imaging.map((r) => (
                    <TR key={r.order.id} role="row" data-imaging-order={r.order.id} className={STACK_660.row}>
                      <td role="cell" className={cn(STACK_660.cell, STACK_660.full, "font-semibold wrap-anywhere")}>
                        {r.order.studyName}
                      </td>
                      <td role="cell" data-label="Modality" className={cn(STACK_660.cell, STACK_660.labelled, "text-ink-2")}>
                        {r.order.modality}
                      </td>
                      <td
                        role="cell"
                        data-label="Ordered"
                        className={cn(STACK_660.cell, STACK_660.labelled, "text-body-sm tnum text-ink-2 @min-[860px]:whitespace-nowrap")}
                      >
                        <DateTimeUnits at={r.order.orderedAt} />
                        {r.orderedByName && (
                          <span data-ordered-by className="mt-[2px] block whitespace-normal text-caption text-ink-3">
                            Ordered by {r.orderedByName}
                          </span>
                        )}
                      </td>
                      {/* The consultant treating when it was ordered, as the report's Referring Consultant names. */}
                      <td role="cell" data-label="Consultant" className={cn(STACK_660.cell, STACK_660.labelled, "text-ink-2")}>
                        {(consultantAt(r.encounter, r.order.orderedAt) ?? r.orderedBy).name}
                      </td>
                      <td role="cell" data-label="Stage" className={cn(STACK_660.cell, STACK_660.labelled)}>
                        <Badge tone={RADIOLOGY_TONE[r.order.status] ?? "neutral"} dot>
                          {RADIOLOGY_STATUS[r.order.status as keyof typeof RADIOLOGY_STATUS] ?? r.order.status}
                        </Badge>
                      </td>
                      <td
                        role="cell"
                        data-label="Impression / Report"
                        className={cn(STACK_660.cell, STACK_660.full, STACK_660.labelled, "text-body-sm text-ink-2")}
                      >
                        {/* The cap sits on the text (max-width on a table cell is not reliable); the whole impression is its tooltip. */}
                        {r.report && (
                          <span className="line-clamp-2 @min-[860px]:max-w-[320px]" title={r.report.impression}>
                            {r.report.impression}
                          </span>
                        )}
                        <AddendaList addenda={addenda.get(r.order.id) ?? []} variant="compact" />
                        {/* The report, on the impression's last line. */}
                        <span className={cn("block", r.report && "mt-[4px]")}>
                          {r.report ? (
                            <TextLink href={`/print/radiology-report/${r.order.id}`} className="whitespace-nowrap">
                              View report
                            </TextLink>
                          ) : (
                            <span data-investigation-stage={r.order.status} className="text-ink-3">
                              {radiologyStageWording(r.order.status)}
                            </span>
                          )}
                        </span>
                      </td>
                    </TR>
                  ))}
                </TBody>
              </Table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === "follow-ups" && (
        <Panel title="Follow-ups" note="Recommended at consultations, newest first" bodyClassName="p-0">
          {followUps.length === 0 ? (
            <EmptyState
              icon={<CalendarCheck strokeWidth={1.5} />}
              title="No follow-ups recommended"
              message="A consultant records a follow-up at the end of a consultation. It appears here with the visit that attended it."
              action={
                canAccess(me.role, "/follow-ups") ? (
                  <Link href="/follow-ups" className={buttonVariants({ variant: "secondary" })}>
                    Open Follow-up List
                  </Link>
                ) : (
                  emptyAction
                )
              }
            />
          ) : (
            <FollowUpHistoryTable
              rows={followUps}
              canOpenFollowUps={canAccess(me.role, "/follow-ups/0")}
            />
          )}
        </Panel>
      )}

      {tab === "surgeries" && (
        <PatientSurgeries
          patientName={p.name}
          rows={surgeries}
          canOpen={canAccess(me.role, "/surgeries/0")}
          planAction={
            canPlanSurgery ? (
              <Link href={`/surgeries/new?patientId=${p.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
                <ClipboardPlus size={14} strokeWidth={2} aria-hidden />
                Plan Surgery
              </Link>
            ) : null
          }
          otListAction={
            canOpenSurgeries ? (
              <Link href="/surgeries" className={buttonVariants({ variant: "secondary" })}>
                Open OT List
              </Link>
            ) : (
              <Link href={`/patients/${p.id}?tab=visits`} className={buttonVariants({ variant: "secondary" })}>
                See Visits
              </Link>
            )
          }
        />
      )}

      {tab === "consents" && (
        <div className="flex flex-col gap-stack">
          {consentSections.allergies && (
            <AllergySection
              patientId={p.id}
              rows={allergyRows}
              legacy={allergyMerged?.legacy ?? null}
              canAdd={canAddAllergy}
              canConvert={canAddAllergy && me.role === "doctor"}
            />
          )}
          {consentSections.medications && (
            <MedicationSection
              patientId={p.id}
              rows={medications}
              canAdd={canAct(me.role, "addMedicationHistory") && canAccess(me.role, `/patients/${p.id}/medications/new`)}
            />
          )}
          {consentSections.generalConsent && (
            <GeneralConsentSection
              patientId={p.id}
              rows={generalConsents}
              canCreate={canAct(me.role, "createGeneralConsent") && canAccess(me.role, `/patients/${p.id}/consents/general/new`)}
              canPrint={canAccess(me.role, "/print/consent-general/0")}
            />
          )}
          {consentSections.procedureConsent && (
            <ProcedureConsentSection rows={procedureConsents} canOpenSurgery={canAccess(me.role, "/surgeries/0")} />
          )}
          {consentSections.valuables && (
            <ValuablesSection
              patientId={p.id}
              rows={valuables}
              canCreate={canAct(me.role, "recordValuables") && canAccess(me.role, `/patients/${p.id}/valuables/new`)}
            />
          )}
          {consentSections.reportDelivery && (
            <ReportDeliverySection
              patientId={p.id}
              rows={reportDeliveries}
              canCreate={canAct(me.role, "recordReportDeliveryConsent") && canAccess(me.role, `/patients/${p.id}/report-delivery/new`)}
            />
          )}
        </div>
      )}

      {tab === "history" && (
        <Panel title="History" note={<>Corrections to this patient&rsquo;s records, newest first</>} bodyClassName="p-0">
          <AuditTrail
            entries={history}
            empty="No corrections have been made. Edits, reschedules, note addenda and voided bills appear here."
          />
        </Panel>
      )}

      {tab === "documents" && (
        <Panel title="Documents" note="Printable, newest first" bodyClassName="p-0">
          {docs.length === 0 ? (
            <EmptyState
              icon={<FileText strokeWidth={1.5} />}
              title="No documents yet"
              message={
                !clinical
                  ? "Final bills appear here once they exist."
                  : printsBills
                    ? "Prescriptions, lab and imaging reports, discharge summaries and final bills appear here once they exist."
                    : "Prescriptions, lab and imaging reports and discharge summaries appear here once they exist."
              }
              action={emptyAction}
            />
          ) : (
            <ul className="divide-y divide-line">
              {docs.map((d) => {
                const Icon = d.icon;
                return (
                  <li
                    key={d.key}
                    data-document={d.key}
                    className="flex items-center gap-[10px] pr-gutter-sm transition-colors duration-150 hover:bg-surface-3 motion-reduce:transition-none sm:pr-gutter"
                  >
                    <Link href={d.href} className="group flex min-w-0 flex-1 items-center gap-[14px] py-[12px] pl-gutter-sm sm:pl-gutter">
                      <span
                        aria-hidden
                        className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-control border border-line bg-surface-3 text-ink-3 group-hover:border-accent-border group-hover:bg-accent-soft group-hover:text-accent"
                      >
                        <Icon size={17} strokeWidth={1.75} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-baseline gap-x-[8px] text-body font-semibold text-ink">
                          {d.kind}
                          {d.number && (
                            <span data-document-number className="font-mono text-caption font-medium text-ink-2 tnum">
                              {d.number}
                            </span>
                          )}
                        </span>
                        <span className="mt-[1px] block truncate text-label text-ink-3">{d.title}</span>
                      </span>
                      <span className="hidden whitespace-nowrap text-label tnum text-ink-3 sm:block">{fmtDateTime(d.at)}</span>
                      <span className="inline-flex items-center gap-[6px] text-label font-medium text-accent group-hover:underline group-hover:underline-offset-2">
                        <Printer size={14} strokeWidth={2} aria-hidden />
                        Print
                      </span>
                    </Link>
                    {d.openHref ? (
                      <Link
                        href={d.openHref}
                        aria-label={`Open Bill${d.number ? ` ${d.number}` : ""}`}
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        Open Bill
                      </Link>
                    ) : (
                      // Where any row has Open Bill, the others keep its width
                      // (unseen), so dates and Print line up down the list.
                      anyOpenBill && (
                        <span
                          aria-hidden
                          data-open-bill-spacer
                          className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "invisible")}
                        >
                          Open Bill
                        </span>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      )}
    </>
  );
}

type EncounterRow = {
  id: number;
  type: string;
  department: string;
  startedAt: Date;
  endedAt: Date | null;
  status: string;
  consultantName: string;
  closedReason: string | null;
  closedNote: string | null;
  closedAt: Date | null;
  closedByName: string | null;
};

function VisitsTable({
  encounters,
  stayByEnc,
  compact = false,
  canConsult,
  consultWrites,
}: {
  encounters: EncounterRow[];
  stayByEnc: Map<number, { dischargedAt: Date | null; admittedAt: Date }>;
  /** Narrow column on the Overview: tighter rows, short link text. */
  compact?: boolean;
  /** Only roles that can open the consultation screen get the link. */
  canConsult: boolean;
  /** False for a read-only viewer (the administrator): the link says "View visit". */
  consultWrites: boolean;
}) {
  // The Overview's narrow column (about 610px at 1280) holds five columns, not six: the department is the
  // consultant's second, quieter line (it also shows in Right Now and Visit Summary), the date sits above the
  // time, and a long name may wrap. So the Record column, with the doctor's Open link, never leaves the panel.
  // Narrower than the table needs (a phone), each visit is a stacked record
  // (STACK_560 / STACK_660), so the status and the Open link are never out of view behind a sideways scroll.
  const S = compact ? STACK_560 : STACK_660;
  return (
    <div className="@container">
      <Table role="table" density={compact ? "compact" : "default"} className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <tr role="row">
            <TH role="columnheader">Date &amp; Time</TH>
            <TH role="columnheader">Type</TH>
            {!compact && <TH role="columnheader">Department</TH>}
            <TH role="columnheader">Consultant</TH>
            <TH role="columnheader">Status</TH>
            <TH role="columnheader" className="text-right">
              Record
            </TH>
          </tr>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {encounters.map((e) => {
            const stay = stayByEnc.get(e.id);
            return (
              <TR key={e.id} role="row" className={S.row}>
                {compact ? (
                  <td role="cell" data-label="Date & Time" className={cn(S.cell, S.labelled, "@min-[560px]:py-[6px] text-body-sm tnum text-ink-2")}>
                    <span className="block whitespace-nowrap">{fmtDate(e.startedAt)},</span>{" "}
                    <span className="block whitespace-nowrap text-caption text-ink-3">{fmtTime(e.startedAt)}</span>
                  </td>
                ) : (
                  <td role="cell" data-label="Date & Time" className={cn(S.cell, S.labelled, "text-body-sm tnum text-ink-2")}>
                    <DateTimeUnits at={e.startedAt} />
                  </td>
                )}
                <td role="cell" data-label="Type" className={cn(S.cell, S.labelled)}>
                  <Badge tone={e.type === "opd" ? "neutral" : "info"}>{e.type.toUpperCase()}</Badge>
                </td>
                {/* May wrap ("Obstetrics &" / "Gynaecology"), so a long department never widens the table past a 1024 window. */}
                {!compact && (
                  <td role="cell" data-label="Department" className={cn(S.cell, S.labelled, "text-ink-2")}>
                    {e.department}
                  </td>
                )}
                {compact ? (
                  <td role="cell" data-label="Consultant" className={cn(S.cell, S.labelled, "@min-[560px]:py-[6px]")}>
                    <span className="block font-medium">
                      <HeldName name={e.consultantName} />
                    </span>{" "}
                    <span className="block text-caption text-ink-3">{e.department}</span>
                  </td>
                ) : (
                  <td role="cell" data-label="Consultant" className={cn(S.cell, S.labelled, "font-medium")}>
                    <HeldName name={e.consultantName} />
                  </td>
                )}
                <td
                  role="cell"
                  data-label="Status"
                  className={cn(S.cell, S.labelled, isClosedVisit(e.status) && (compact ? "@min-[560px]:py-[8px]" : "@min-[660px]:py-[8px]"))}
                >
                  <StatusBadge status={e.status} />
                  <VisitClosureLine c={e} className="mt-[4px] max-w-[320px] whitespace-normal" />
                </td>
                <td role="cell" data-label="Record" className={cn(S.cell, S.labelled, S.end, "whitespace-nowrap")}>
                  {e.type === "opd" ? (
                    canConsult ? (
                      <TextLink href={`/doctor/consult/${e.id}`}>
                        {consultWrites ? (compact ? "Open" : "Open consultation") : compact ? "View" : "View visit"}
                      </TextLink>
                    ) : (
                      <span className="text-body-sm text-ink-3">OPD visit</span>
                    )
                  ) : stay ? (
                    // Two units, so a narrow column breaks between the dates, never inside one.
                    <span className="whitespace-normal text-body-sm text-ink-3">
                      <span className="whitespace-nowrap">Stay {fmtDate(stay.admittedAt)}</span>
                      {stay.dischargedAt ? (
                        <>
                          {" "}
                          <span className="whitespace-nowrap">to {fmtDate(stay.dischargedAt)}</span>
                        </>
                      ) : (
                        ", ongoing"
                      )}
                    </span>
                  ) : (
                    <span className="text-body-sm text-ink-3">Inpatient stay</span>
                  )}
                </td>
              </TR>
            );
          })}
        </TBody>
      </Table>
    </div>
  );
}

/** A visit at Consulted or later: the consultation is done (the OPD Queue's `done`). */
function pastConsultation(status: string): boolean {
  return (
    ENCOUNTER_STATUS_ORDER.indexOf(status as EncounterStatus) >= ENCOUNTER_STATUS_ORDER.indexOf("consulted")
  );
}

function Overview({
  p,
  encounters,
  openStay,
  currentBed,
  bookAction,
  canConsult,
  consultWrites,
  opensConsultation,
  canOpenBeds,
  canEdit,
  consent,
  aadhaar,
  allergySummary,
}: {
  p: typeof patient.$inferSelect;
  encounters: EncounterRow[];
  openStay?: { admittedAt: Date };
  currentBed?: { bedId: number; bedNumber: string; wardName: string };
  /** The secondary Book OPD Visit (the banner holds the primary one), or nothing for a role that cannot book. */
  bookAction: React.ReactNode;
  canConsult: boolean;
  consultWrites: boolean;
  /** May run openConsultation (the doctor): Open Consultation then marks the visit In Consultation (D-36). */
  opensConsultation: boolean;
  canOpenBeds: boolean;
  /** May open Edit Patient: a blank allergy field then offers "Update". */
  canEdit: boolean;
  /** Registration consent on record, or null: shown as "Consent not recorded". */
  consent: ConsentOnRecord | null;
  /** The masked Aadhaar number or null; registered at casualty without one; may this role reveal it (the administrator). */
  aadhaar: { masked: string | null; casualty: boolean; canReveal: boolean };
  /**
   * The allergy list merged with the registration text (Phase 5, B6): the
   * Clinical Flags read it. Null for the billing desk, which is shown no
   * Clinical Flags (allergies, blood group; owner, 13 Nov 2026).
   */
  allergySummary: AllergySummary | null;
}) {
  // A visit closed as Entered in Error or Left Without Being Seen was never a
  // visit seen: it is listed with its closure, not counted here.
  const seen = encounters.filter((e) => !isClosedVisit(e.status));
  const closedCount = encounters.length - seen.length;
  const opdCount = seen.filter((e) => e.type === "opd").length;
  const ipdCount = seen.length - opdCount;
  const lastSeen = seen[0]?.startedAt;
  const firstSeen = seen[seen.length - 1]?.startedAt;
  const departments = [...new Set(seen.map((e) => e.department))];
  const allergies = p.allergies?.trim();
  const allergy = allergySummary?.state ?? null;

  // An OPD visit still moving through today's clinic.
  const activeOpd = encounters.find(
    (e) => e.type === "opd" && ["waiting", "vitals_done", "in_consultation", "admission_advised"].includes(e.status)
  );

  return (
    <div className="grid grid-cols-12 gap-stack">
      <div className="col-span-12 flex min-w-0 flex-col gap-stack xl:col-span-8">
        <Panel title="Right Now" bodyClassName="px-gutter-sm py-[16px] sm:px-gutter">
          {openStay && currentBed ? (
            <NowLine
              tone="info"
              icon={<BedDouble strokeWidth={1.75} />}
              action={
                canOpenBeds && (
                  <Link href={`/beds/${currentBed.bedId}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
                    Ward Record
                  </Link>
                )
              }
            >
              <p className="text-body text-ink">
                Admitted in{" "}
                <span className="font-semibold">
                  {currentBed.wardName} · {currentBed.bedNumber}
                </span>
              </p>
              <p className="mt-[2px] text-label text-ink-3 tnum">Day {dayOfStay(openStay.admittedAt)} of stay</p>
            </NowLine>
          ) : activeOpd ? (
            <NowLine
              tone="info"
              icon={<Stethoscope strokeWidth={1.75} />}
              action={
                canConsult && (
                  // D-36 (owner decision A), the record's half: for the doctor, on a visit
                  // before Consulted, Open Consultation marks it In Consultation and opens
                  // it, as the OPD Queue's button and the queue's name do; otherwise
                  // (the administrator's View Visit, a visit already seen) it only opens it.
                  <OpenConsultationLink
                    encounterId={activeOpd.id}
                    marksInConsultation={opensConsultation && !pastConsultation(activeOpd.status)}
                    className={buttonVariants({ variant: "secondary", size: "md" })}
                  >
                    {consultWrites ? "Open Consultation" : "View Visit"}
                  </OpenConsultationLink>
                )
              }
            >
              <p className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px] text-body text-ink">
                <span>
                  In today&rsquo;s OPD with <span className="font-semibold">{activeOpd.consultantName}</span>
                </span>
                <StatusBadge status={activeOpd.status} />
              </p>
              <p className="mt-[2px] text-label text-ink-3">{activeOpd.department}</p>
            </NowLine>
          ) : (
            <NowLine tone="neutral" icon={<House strokeWidth={1.75} />} action={bookAction}>
              <p className="text-body font-medium text-ink">Not in the hospital right now.</p>
              {lastSeen && <p className="mt-[2px] text-label text-ink-3 tnum">Last seen {fmtDate(lastSeen)}.</p>}
            </NowLine>
          )}
        </Panel>

        <Panel
          title="Recent Visits"
          bodyClassName="p-0"
          actions={
            encounters.length > 5 ? (
              <CardLink href={`/patients/${p.id}?tab=visits`} className="-mr-[8px]">
                All {encounters.length} visits
              </CardLink>
            ) : undefined
          }
        >
          {encounters.length === 0 ? (
            <EmptyState
              icon={<Stethoscope strokeWidth={1.5} />}
              title="No encounters on record"
              message={`${p.name} is registered but has not been seen yet. Book an OPD visit to place them in today's queue for a consultant.`}
              action={bookAction}
            />
          ) : (
            <VisitsTable
              encounters={encounters.slice(0, 5)}
              stayByEnc={new Map()}
              compact
              canConsult={canConsult}
              consultWrites={consultWrites}
            />
          )}
        </Panel>
      </div>

      <div className="col-span-12 flex min-w-0 flex-col gap-stack xl:col-span-4">
        {/* Clinical Flags first (UI-01): on a phone it is the first thing
            under the visits, ahead of the registration details. */}
        {allergySummary && (
        <Panel title="Clinical Flags" bodyClassName={RAIL_BODY}>
          <RailList>
            <RailRow
              size="md"
              label="Blood Group"
              value={p.bloodGroup ? <BloodGroupChip group={p.bloodGroup} /> : "Not recorded"}
              tone={p.bloodGroup ? "default" : "muted"}
            />
            <RailBlock size="md" label="Allergies">
              {allergy === "recorded" ? (
                <p
                  data-allergy="recorded"
                  className="mt-[2px] flex items-start gap-[6px] rounded-control border border-critical-border bg-critical-soft px-[10px] py-[8px] text-label font-medium text-critical"
                >
                  <TriangleAlert size={13} strokeWidth={2.5} aria-hidden className="mt-[2px] shrink-0" />
                  <span className="min-w-0 break-words">
                    <AllergyItems summary={allergySummary} />
                  </span>
                </p>
              ) : allergy === "none-known" ? (
                <p className="mt-[2px]">
                  <span
                    data-allergy="none-known"
                    title={allergies}
                    className="inline-flex rounded-chip border border-line bg-surface-3 px-[7px] text-label font-medium leading-[22px] text-ink-2"
                  >
                    {NIL_KNOWN}
                  </span>
                </p>
              ) : (
                <p
                  data-allergy="not-recorded"
                  className="mt-[2px] flex flex-wrap items-center gap-x-[6px] gap-y-[4px] rounded-control border border-warn-border bg-warn-soft px-[10px] py-[7px] text-label font-semibold text-warn"
                >
                  <TriangleAlert size={13} strokeWidth={2.5} aria-hidden className="shrink-0" />
                  {NOT_RECORDED}
                  {canEdit && (
                    <>
                      <span aria-hidden>·</span>
                      <Link href={`/patients/${p.id}/edit`} className="underline underline-offset-2 hover:text-ink">
                        Update
                      </Link>
                    </>
                  )}
                </p>
              )}
            </RailBlock>
          </RailList>
        </Panel>
        )}

        <Panel title="Registration" bodyClassName={RAIL_BODY}>
          <RailList>
            <RailRow size="md" label="UHID" value={<span className="font-mono text-label">{p.uhid}</span>} />
            <RailRow size="md" label="Registered" value={fmtDate(p.createdAt)} />
            <RailRow size="md" label="Age / Sex" value={`${p.age} years · ${SEX_LABEL[p.sex]}`} />
            <RailRow size="md" label="Mobile" value={p.phone} />
            <RailBlock size="md" label="Address">
              <span className="break-words">{p.address}</span>
            </RailBlock>
            {/* Masked always; "not recorded" when there is none (never forced on
                an existing patient: Edit Details adds it). The administrator
                alone may ask for the full number, once, audited. */}
            <RailBlock size="md" label="Aadhaar">
              <span data-aadhaar-status className={aadhaar.masked ? "font-mono tnum" : "text-ink-3"}>
                {aadhaar.masked
                  ? `Aadhaar: ${aadhaar.masked}`
                  : aadhaar.casualty
                    ? AADHAAR_NOT_RECORDED_CASUALTY
                    : AADHAAR_NOT_RECORDED}
              </span>
              {aadhaar.masked && aadhaar.canReveal && <AadhaarReveal patientId={p.id} />}
            </RailBlock>
            {/* What the clerk confirmed at registration. No row (seeded
                patients, registrations before consent was asked) is shown as
                exactly that, never as consent. */}
            <RailBlock size="md" label="Consent" data-consent-status>
              {consent ? (
                <span>
                  Consent recorded: {fmtDateTime(consent.recordedAt)}, by {consent.recordedByName ?? "an unknown user"},
                  version {consent.version}
                </span>
              ) : (
                <span className="text-ink-3">Consent not recorded</span>
              )}
            </RailBlock>
          </RailList>
        </Panel>

        <Panel title="Visit Summary" bodyClassName="p-0">
          {encounters.length === 0 ? (
            <EmptyState
              variant="line"
              title={<>No visits yet. The first OPD booking starts this patient&rsquo;s history.</>}
            />
          ) : (
            <>
              {/* The three counts as one figure strip: cells on hairline gaps, as on the OPD Queue.
                  In the narrow side column (about 300px at 1280) equal thirds broke "Out-patient"
                  at its hyphen, so each column takes its label's width (labels never wrap) and
                  shares out the rest, on slightly tighter cell padding. Each number still sits at
                  the foot of its cell, on one line with the others. */}
              <ul className="grid grid-cols-[repeat(3,auto)] gap-px border-b border-line bg-line">
                <StatCell label="Visits" className={VISIT_COUNT_CELL}>
                  <FigureValue value={seen.length} size="md" className="mt-[6px]" />
                </StatCell>
                <StatCell label="Out-patient" className={VISIT_COUNT_CELL}>
                  <FigureValue value={opdCount} size="md" className="mt-[6px]" />
                </StatCell>
                <StatCell label="Inpatient" className={VISIT_COUNT_CELL}>
                  <FigureValue value={ipdCount} size="md" className="mt-[6px]" />
                </StatCell>
              </ul>
              <div className="px-gutter-sm py-[4px] sm:px-gutter">
                <RailList>
                  <RailRow size="md" label="First Seen" value={fmtDate(firstSeen)} />
                  <RailRow size="md" label="Last Seen" value={fmtDate(lastSeen)} />
                  {closedCount > 0 && <RailRow size="md" label="Closed, Not Seen" value={closedCount} tone="muted" />}
                  <RailBlock size="md" label="Departments Seen">
                    <span className="mt-[2px] flex flex-wrap gap-[6px]">
                      {departments.map((d) => (
                        <Badge key={d} className="max-w-full whitespace-normal">
                          {d}
                        </Badge>
                      ))}
                    </span>
                  </RailBlock>
                </RailList>
              </div>
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}

/**
 * One line of "Right Now": a tone tile with the place's icon, what is true now
 * (and one quieter line under it), then the next step on the right. The words
 * carry the meaning; the tile is decorative.
 */
function NowLine({
  tone,
  icon,
  action,
  children,
}: {
  tone: StatusTone;
  icon: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-[14px] gap-y-[12px]">
      <span
        aria-hidden
        className={cn(
          "flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-control border [&_svg]:h-[18px] [&_svg]:w-[18px]",
          TONE_SOFT[tone]
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1 basis-[200px]">{children}</div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-[8px]">{action}</div>}
    </div>
  );
}
