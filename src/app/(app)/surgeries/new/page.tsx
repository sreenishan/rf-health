import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardPlus, Scissors, Search, UserPlus, UserRoundSearch, Users } from "lucide-react";
import { desc, eq } from "drizzle-orm";
import { db, encounter, first, patient } from "@/lib/db";
import { planSurgery } from "@/app/actions/surgery";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import { isClosedVisit } from "@/lib/visit-closure";
import {
  ANAESTHESIA_MAX,
  ANAESTHESIA_SUGGESTIONS,
  MAX_AHEAD_DAYS,
  NOTES_MAX,
  PROCEDURE_MAX,
  THEATRES,
  dateValue,
} from "@/lib/surgery";
import { ageSex, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { PatientHeader } from "@/components/patient-header";
import { withParams } from "../../appointments/_lib/scheduling";
import { searchPatients } from "../../appointments/_lib/scheduling-ui";
import { plannableSurgeons } from "../_lib/queries";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * Plan a surgery case: who, what, by whom. Opened from a patient's record
 * (`?patientId=`), or from the surgery list with a patient search first. The
 * case starts tentative; a tentative date and a preferred theatre may be noted
 * but reserve nothing. The theatre and time are booked from the case record
 * once a doctor has found the patient fit.
 *
 * Only consultants in a specialty that performs surgery (Masters, Specialties)
 * are offered as the surgeon; with none, the page says so instead of a form.
 */
export default async function PlanSurgeryPage({
  searchParams,
}: {
  searchParams: Promise<{ patientId?: string; q?: string }>;
}) {
  const user = await requirePageAccess();
  // The OT list is open to front desk and nurses; planning is a doctor's.
  if (!canAct(user.role, "planSurgery")) redirect("/no-access");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const patientId = parseId(sp.patientId);

  const selected =
    patientId
      ? await db.select().from(patient).where(eq(patient.id, patientId)).then(first)
      : undefined;
  const fromRecord = !!selected && !q;
  const surgeons = await plannableSurgeons();

  return (
    <>
      <PageHeader
        title="Plan Surgery"
        subtitle={selected ? `${selected.name} · ${selected.uhid}` : "Choose the patient first"}
        breadcrumb={
          <>
            {canAccess(user.role, "/surgeries") ? (
              <Link href="/surgeries" className="hover:text-accent hover:underline">
                Surgeries
              </Link>
            ) : (
              <span>Surgeries</span>
            )}
            <span className="mx-1.5">/</span>
            <span>Plan Surgery</span>
          </>
        }
        actions={
          selected && fromRecord ? (
            <Link href={`/patients/${selected.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
              Back to patient record
            </Link>
          ) : undefined
        }
      />

      {surgeons.length === 0 ? (
        <Panel bodyClassName="p-0">
          <EmptyState
            icon={<Scissors strokeWidth={1.5} />}
            title="No specialty performs surgery"
            message="A surgery is planned with a consultant whose specialty performs surgery. None is set up that way now. An administrator turns it on for a specialty in Masters, Specialties."
            action={
              canAccess(user.role, "/masters/specialties") ? (
                <Link href="/masters/specialties" className={buttonVariants({ variant: "secondary" })}>
                  Open Specialties
                </Link>
              ) : selected ? (
                <Link href={`/patients/${selected.id}`} className={buttonVariants({ variant: "secondary" })}>
                  Back to patient record
                </Link>
              ) : canAccess(user.role, "/surgeries") ? (
                <Link href="/surgeries" className={buttonVariants({ variant: "secondary" })}>
                  Open the surgery list
                </Link>
              ) : undefined
            }
          />
        </Panel>
      ) : selected ? (
        <PlanForm patientRow={selected} surgeons={surgeons} doctorConsultantId={user.consultantId} q={q} />
      ) : (
        <PatientSearch q={q} canRegister={canAccess(user.role, "/patients/new")} canOpenRegister={canAccess(user.role, "/patients")} />
      )}
    </>
  );
}

async function PlanForm({
  patientRow,
  surgeons,
  doctorConsultantId,
  q,
}: {
  patientRow: typeof patient.$inferSelect;
  surgeons: { id: number; name: string; department: string }[];
  doctorConsultantId: number | null;
  q: string;
}) {
  // A visit closed without a consultation (Entered in Error, Left Without
  // Being Seen) is not one a surgery can belong to.
  const visits = (
    await db
      .select({
        id: encounter.id,
        type: encounter.type,
        department: encounter.department,
        startedAt: encounter.startedAt,
        endedAt: encounter.endedAt,
        status: encounter.status,
      })
      .from(encounter)
      .where(eq(encounter.patientId, patientRow.id))
      .orderBy(desc(encounter.startedAt), desc(encounter.id))
      .limit(20)
  ).filter((v) => !isClosedVisit(v.status));
  // The visit still open (an admission, or today's OPD visit) is the likely
  // one; it is shown preselected and can be changed or cleared.
  const open = visits.find((v) => !v.endedAt && v.status !== "billed");
  // The signed-in doctor, when they are one of the surgeons offered; otherwise
  // nobody is preselected and the surgeon is chosen deliberately.
  const self = surgeons.find((s) => s.id === doctorConsultantId);
  const today = new Date();
  const minDay = dateValue(today);
  const maxDay = dateValue(new Date(today.getFullYear(), today.getMonth(), today.getDate() + MAX_AHEAD_DAYS));

  return (
    <form action={planSurgery}>
      <SubmissionToken />
      <input type="hidden" name="patientId" value={patientRow.id} />
      <PatientHeader
        patient={patientRow}
        right={
          <Link
            href={withParams("/surgeries/new", { q: q || undefined })}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            <UserRoundSearch size={13} strokeWidth={2} />
            Change patient
          </Link>
        }
      />

      <Panel title="Surgery" className="mb-[20px]">
        <FieldGrid>
          <Field label="Procedure" required span={8} hint="As it should read on the theatre list.">
            <Input name="procedureName" required maxLength={PROCEDURE_MAX} autoComplete="off" />
          </Field>
          <Field label="Surgeon" required span={4} hint="Consultants in a specialty that performs surgery.">
            <Select name="surgeonId" required defaultValue={self ? String(self.id) : ""}>
              <option value="" disabled>
                Choose the surgeon
              </option>
              {surgeons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.department}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Visit or admission" span={6} hint="The encounter this surgery belongs to, if any.">
            <Select name="encounterId" defaultValue={open ? String(open.id) : ""}>
              <option value="">Not linked to a visit</option>
              {visits.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.type === "ipd" ? "Admission" : "OPD visit"} · {v.department} · {fmtDate(v.startedAt)} ·{" "}
                  {ENCOUNTER_STATUS[v.status as EncounterStatus] ?? v.status}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Planned anaesthesia" span={6} hint="Optional, as you would write it. Suggestions appear while typing.">
            <Input name="anaesthesia" list="anaesthesia-suggestions" maxLength={ANAESTHESIA_MAX} autoComplete="off" />
          </Field>
          <datalist id="anaesthesia-suggestions">
            {ANAESTHESIA_SUGGESTIONS.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
          <Field label="Tentative date" span={6} hint="Optional. A plan only: no theatre is reserved until the case is scheduled.">
            <Input type="date" name="tentativeDate" min={minDay} max={maxDay} className="tnum" />
          </Field>
          <Field label="Preferred theatre" span={6} hint="Optional. Offered first when the case is scheduled.">
            <Select name="preferredTheatre" defaultValue="">
              <option value="">No preference</option>
              {THEATRES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Notes" span={12} hint="Optional. Anything the reviewing doctor or the theatre team should know.">
            <Textarea name="notes" maxLength={NOTES_MAX} rows={3} />
          </Field>
        </FieldGrid>
      </Panel>

      <div className="flex flex-col gap-[12px] rounded-[12px] border border-line bg-white px-[20px] py-[14px] shadow-[var(--shadow-card)] sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[12.5px] text-ink-3">
          The case is recorded as <span className="font-semibold text-ink">Tentative</span> for{" "}
          <span className="font-semibold text-ink">{patientRow.name}</span>. It goes to a doctor&rsquo;s review next;
          a theatre is booked only once the patient is found fit.
        </p>
        <SubmitButton size="lg">
          <ClipboardPlus size={15} strokeWidth={2} />
          Plan Surgery
        </SubmitButton>
      </div>
    </form>
  );
}

/** Step one when no patient was given: name, UHID or phone, as on the booking form. */
async function PatientSearch({ q, canRegister, canOpenRegister }: { q: string; canRegister: boolean; canOpenRegister: boolean }) {
  const results = await searchPatients(q);
  return (
    <Panel
      title="Patient"
      bodyClassName="p-0"
      actions={<span className="text-[12px] text-ink-3">{q ? `${results.length} matching “${q}”` : "Most recent registrations"}</span>}
    >
      <form method="get" action="/surgeries/new" className="flex items-center gap-2 border-b border-line p-[12px]">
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
            placeholder="Name, UHID or phone"
            className="pl-7"
          />
        </span>
        <button type="submit" className={buttonVariants({ variant: "secondary", size: "md" })}>
          Search
        </button>
      </form>

      {results.length === 0 ? (
        <EmptyState
          icon={<UserRoundSearch strokeWidth={1.5} />}
          title={q ? `No patient matches “${q}”` : "No patients registered yet"}
          message="Search by any part of the name, the UHID as printed on the file, or the phone number on record."
          action={
            canRegister ? (
              <Link href="/patients/new" className={buttonVariants({ size: "md" })}>
                <UserPlus size={14} strokeWidth={2} />
                Register Patient
              </Link>
            ) : canOpenRegister ? (
              <Link href="/patients" className={buttonVariants({ variant: "secondary", size: "md" })}>
                <Users size={14} strokeWidth={2} />
                Open patient register
              </Link>
            ) : (
              <Link href="/surgeries/new" className={buttonVariants({ variant: "secondary", size: "md" })}>
                Show recent patients
              </Link>
            )
          }
        />
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>Patient</TH>
              <TH className="w-[150px]">UHID</TH>
              <TH className="w-[90px]">Age / Sex</TH>
              <TH className="w-[130px]">Phone</TH>
              <TH className="w-[130px]">Registered</TH>
            </tr>
          </THead>
          <TBody>
            {results.map((p) => (
              <TR key={p.id} clickable className="relative">
                <TD className="whitespace-nowrap">
                  <Link
                    href={withParams("/surgeries/new", { patientId: p.id, q: q || undefined })}
                    className="font-semibold text-ink after:absolute after:inset-0 hover:text-accent"
                  >
                    {p.name}
                  </Link>
                </TD>
                <TDCode>{p.uhid}</TDCode>
                <TD className="tnum text-ink-2">{ageSex(p.age, p.sex)}</TD>
                <TD className="tnum text-ink-2">{p.phone}</TD>
                <TD className="text-[12.5px] text-ink-2">{fmtDate(p.createdAt)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Panel>
  );
}
