import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardPlus, Search, UserPlus, UserRoundSearch, Users } from "lucide-react";
import { asc, desc, eq } from "drizzle-orm";
import { consultant, db, encounter, first, patient } from "@/lib/db";
import { planSurgery } from "@/app/actions/surgery";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import { ANAESTHESIA_TYPES, NOTES_MAX, PROCEDURE_MAX } from "@/lib/surgery";
import { ageSex, fmtDate } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { PatientHeader } from "@/components/patient-header";
import { withParams } from "../../appointments/_lib/scheduling";
import { searchPatients } from "../../appointments/_lib/scheduling-ui";

export const dynamic = "force-dynamic";

/**
 * Plan a surgery: who, what, by whom. Opened from a patient's record
 * (`?patientId=`), or from the OT list with a patient search first. The theatre
 * and time are not chosen here; the surgery is scheduled from its own record
 * once they are agreed.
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
  const patientId = Number(sp.patientId);

  const selected =
    Number.isInteger(patientId) && patientId > 0
      ? await db.select().from(patient).where(eq(patient.id, patientId)).then(first)
      : undefined;
  const fromRecord = !!selected && !q;

  return (
    <>
      <PageHeader
        title="Plan Surgery"
        subtitle={selected ? `${selected.name} · ${selected.uhid}` : "Choose the patient first"}
        breadcrumb={
          <>
            {canAccess(user.role, "/surgeries") ? (
              <Link href="/surgeries" className="hover:text-accent hover:underline">
                OT List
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

      {selected ? (
        <PlanForm patientRow={selected} doctorConsultantId={user.consultantId} q={q} />
      ) : (
        <PatientSearch q={q} canRegister={canAccess(user.role, "/patients/new")} canOpenRegister={canAccess(user.role, "/patients")} />
      )}
    </>
  );
}

async function PlanForm({
  patientRow,
  doctorConsultantId,
  q,
}: {
  patientRow: typeof patient.$inferSelect;
  doctorConsultantId: number | null;
  q: string;
}) {
  const [surgeons, visits] = await Promise.all([
    db.select().from(consultant).orderBy(asc(consultant.department), asc(consultant.name)),
    db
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
      .limit(20),
  ]);
  // The visit still open (an admission, or today's OPD visit) is the likely
  // one; it is shown preselected and can be changed or cleared.
  const open = visits.find((v) => !v.endedAt && v.status !== "billed");
  const defaultSurgeon = surgeons.find((s) => s.id === doctorConsultantId) ?? surgeons[0];

  return (
    <form action={planSurgery}>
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
          <Field label="Surgeon" required span={4}>
            <Select name="surgeonId" required defaultValue={String(defaultSurgeon?.id ?? "")}>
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
          <Field label="Planned anaesthesia" span={6}>
            <Select name="anaesthesia" defaultValue="">
              <option value="">Not decided yet</option>
              {ANAESTHESIA_TYPES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Notes" span={12} hint="Optional. Anything the theatre team should know when scheduling.">
            <Textarea name="notes" maxLength={NOTES_MAX} rows={3} />
          </Field>
        </FieldGrid>
      </Panel>

      <div className="flex flex-col gap-[12px] rounded-[12px] border border-line bg-white px-[20px] py-[14px] shadow-[var(--shadow-card)] sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[12.5px] text-ink-3">
          The surgery is recorded as <span className="font-semibold text-ink">Planned</span> for{" "}
          <span className="font-semibold text-ink">{patientRow.name}</span>. Choose the theatre and time from its
          record once they are agreed.
        </p>
        <Button type="submit" size="lg">
          <ClipboardPlus size={15} strokeWidth={2} />
          Plan Surgery
        </Button>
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
