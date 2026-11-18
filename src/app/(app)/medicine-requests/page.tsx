import Link from "next/link";
import { ClipboardList, PackageCheck, PackageX, Pill } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { inpatientsInBeds, requestsOpenOrSince, type RequestRow } from "@/lib/medicine-request-data";
import { SOURCE_LABEL, isOpenRequest, worklistOrder } from "@/lib/medicine-request";
import { drugLabel } from "@/lib/drug-identity";
import { cn, fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { RequestStatusPill, UrgencyPill } from "@/components/medicine-request-ui";
import { casualtyBoard } from "@/app/(app)/emergency/_lib/board";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

const NOTE = "text-caption text-ink-3";

/**
 * Medicine Requests, the ward's and Casualty's side (hospital feedback step
 * 4): every request still with Pharmacy and those closed in the last two
 * days, each with its status as the nurse sees it (Requested, Ready, Issued,
 * or Not available with Pharmacy's reason), and the patients a request may
 * be raised for (in a bed now, or on today's casualty board), each opening
 * that patient's requests and the request form.
 */
export default async function MedicineRequestsPage() {
  const user = await requirePageAccess();
  await ensureSeeded();
  const now = new Date();
  const since = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  const rows = await requestsOpenOrSince(since);
  const open = rows.filter((r) => isOpenRequest(r.request.status)).sort((a, b) => worklistOrder(a.request, b.request));
  const closed = rows.filter((r) => !isOpenRequest(r.request.status));
  const inpatients = await inpatientsInBeds();
  const casualty = (await casualtyBoard(now)).filter((r) => r.encounterType !== "ipd");
  const raises = canAct(user.role, "raiseMedicineRequest");

  const figures: FigureCardItem[] = [
    { label: "With Pharmacy", value: open.length, icon: ClipboardList, tone: open.length ? "warn" : "ok" },
    { label: "Ready to collect", value: open.filter((r) => r.request.status === "ready").length, icon: PackageCheck },
    { label: "Issued (2 days)", value: closed.filter((r) => r.request.status === "issued").length, icon: Pill },
    {
      label: "Not available (2 days)",
      value: closed.filter((r) => r.request.status === "not_available").length,
      icon: PackageX,
      tone: closed.some((r) => r.request.status === "not_available") ? "critical" : "ok",
    },
  ];

  return (
    <>
      <PageHeader
        title="Medicine Requests"
        subtitle="Medicines asked of Pharmacy for ward and casualty patients, on a doctor's order"
      />

      <FigureCard label="Request summary" figures={figures} size="md" />

      <div className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-stack">
          <Panel title="With Pharmacy" note={open.length ? "requested or ready, most urgent first" : "nothing open"} bodyClassName="p-0">
            {open.length === 0 ? (
              <EmptyState variant="line" title="No request is waiting on Pharmacy." />
            ) : (
              <RequestTable rows={open} />
            )}
          </Panel>
          <Panel title="Closed in the Last Two Days" note="issued, or not available with the reason" bodyClassName="p-0">
            {closed.length === 0 ? (
              <EmptyState variant="line" title="Nothing has been issued or closed in the last two days." />
            ) : (
              <RequestTable rows={closed} />
            )}
          </Panel>
        </div>

        <aside className="min-w-0">
          <Panel title={raises ? "Raise a Request" : "Patients"} note="in a bed now, or in Casualty today" bodyClassName="px-gutter-sm py-[12px] sm:px-gutter">
            {inpatients.length === 0 && casualty.length === 0 ? (
              <p className="text-body-sm text-ink-3">No patient is in a bed or on the casualty board.</p>
            ) : (
              <ul className="divide-y divide-line">
                {inpatients.map((p) => (
                  <li key={`ipd-${p.admissionId}`} className="flex items-center justify-between gap-[8px] py-[8px]">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-ink">{p.patientName}</span>
                      <span className={cn("block tnum", NOTE)}>
                        {p.wardName} · {p.bedNumber}
                      </span>
                    </span>
                    <Link
                      href={`/medicine-requests/${p.encounterId}`}
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                      aria-label={`Medicine requests for ${p.patientName}`}
                    >
                      {raises ? "Request" : "Open"}
                    </Link>
                  </li>
                ))}
                {casualty.map((c) => (
                  <li key={`cas-${c.encounterId}`} className="flex items-center justify-between gap-[8px] py-[8px]">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-ink">{c.patientName}</span>
                      <span className={cn("block tnum", NOTE)}>{SOURCE_LABEL.casualty}</span>
                    </span>
                    <Link
                      href={`/medicine-requests/${c.encounterId}`}
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                      aria-label={`Medicine requests for ${c.patientName}`}
                    >
                      {raises ? "Request" : "Open"}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </aside>
      </div>
    </>
  );
}

function RequestTable({ rows }: { rows: RequestRow[] }) {
  return (
    <Table aria-label="Medicine requests">
      <THead>
        <tr>
          <TH>Patient / From</TH>
          <TH>Medicine</TH>
          <TH numeric>Qty</TH>
          <TH>Urgency</TH>
          <TH>Status</TH>
          <TH>Raised</TH>
        </tr>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={r.request.id} data-request-id={r.request.id} className="align-top">
            <TD className="align-top">
              <Link href={`/medicine-requests/${r.request.encounterId}`} className="font-medium text-ink hover:text-accent">
                {r.patientName}
              </Link>
              <span className={cn("block", NOTE)}>
                {r.request.source === "ward" ? (r.wardName ?? SOURCE_LABEL.ward) : SOURCE_LABEL.casualty}
              </span>
            </TD>
            <TD className="align-top">
              {drugLabel(r.drug)}
              <span className={cn("block", NOTE)}>{r.drug.form}</span>
            </TD>
            <TD numeric className="align-top font-semibold">
              {r.request.qty}
            </TD>
            <TD className="align-top">
              <UrgencyPill urgency={r.request.urgency} />
            </TD>
            <TD className="align-top">
              <RequestStatusPill status={r.request.status} />
              {r.request.notAvailableReason && (
                <span className="mt-[2px] block text-label text-critical">{r.request.notAvailableReason}</span>
              )}
            </TD>
            <TD className="align-top tnum text-label text-ink-2">
              {fmtDateTime(r.request.requestedAt)}
              <span className={cn("block", NOTE)}>
                {r.requestedByName} · {r.orderingDoctor}
              </span>
            </TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
