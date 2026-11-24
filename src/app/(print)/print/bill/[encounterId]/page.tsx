import { Fragment } from "react";
import { notFound } from "next/navigation";
import { DocFieldRow, PrintLayout } from "@/components/print-layout";
import {
  amountInWords,
  billNo,
  getBillSummary,
  getBillingContext,
  groupLinesByCategory,
  reversalsByLine,
  wardLabel,
  ROOM_RENT,
  STATUS_BILLED,
} from "@/lib/billing";
import { inr } from "@/lib/money";
import { ageSex, fmtDate } from "@/lib/utils";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { billTitle } from "@/lib/document-titles";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the bill and its number (UI-12). */
export async function generateMetadata({ params }: { params: Promise<{ encounterId: string }> }) {
  return billTitle((await params).encounterId);
}

const PAYER_TYPE_LABEL: Record<string, string> = {
  cash: "Cash",
  tpa: "TPA",
  corporate: "Corporate",
};

/**
 * §5.11 — the final bill. One of the three documents management physically
 * holds, so every figure on it is derived from the posted `bill_line` rows and
 * nothing is recomputed differently here: line shares re-add to the line
 * amount, and the line totals re-add to the gross.
 *
 * A charge reversed while the bill was voided (GAP-010) prints as it was
 * posted, marked reversed, with its reversal entry (negative) beside it in the
 * same category, so the bill shows both and every total is net of the two.
 *
 * Only a billed visit has a final bill (GAP-066). Before the final bill is
 * generated, and while a voided bill awaits its revision, the same address
 * prints a PROVISIONAL BILL: the charges posted so far, with no bill number
 * (one is given only to a final bill) and a note that more may be added.
 *
 * Printed by the billing desk, the insurance desk and the administrator only
 * (owner decision D-10, BILL_PRINT_ROLES in @/lib/access): any other role is
 * shown No access, and the refusal is recorded (GAP-090).
 */
export default async function FinalBillPage({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  await requirePageAccess();
  const { encounterId: raw } = await params;
  const encounterId = parseId(raw);
  if (!encounterId) notFound();

  const ctx = await getBillingContext(encounterId);
  if (!ctx) notFound();

  const { encounter: enc, patient, consultant, payer, admission, ward } = ctx;
  const summary = await getBillSummary(encounterId);
  const groups = groupLinesByCategory(summary.lines);
  const { reversed, reversing } = reversalsByLine(summary.reversals);
  // Sl. numbers as printed, so a reversal can name the line it reverses.
  const serial = new Map(groups.flatMap((g) => g.lines).map((l, i) => [l.id, i + 1]));

  // Room-rent detail, so the differential on the totals block can be shown as
  // "₹5,500/day against ₹3,000/day covered × 3 days" rather than a bare figure.
  // Only room-rent lines in force: a reversed day and its reversal entry cancel.
  const roomLines = summary.lines.filter(
    (l) => l.category === ROOM_RENT && !reversed.has(l.id) && !reversing.has(l.id)
  );
  const roomDays = roomLines.reduce((n, l) => n + l.qty, 0);
  const roomRates = [...new Set(roomLines.map((l) => l.rate))];
  const singleRoomRate = roomRates.length === 1 ? roomRates[0] : null;

  const isRefund = summary.balance < 0;
  const balance = Math.abs(summary.balance);
  // A final bill (with its number) only once the visit is billed.
  const isFinal = enc.status === STATUS_BILLED;

  const meta = [
    ...(isFinal
      ? [
          { label: "Bill No", value: await billNo(enc.id) },
          { label: "Bill Date", value: fmtDate(summary.billDate) },
        ]
      : [{ label: "Printed", value: fmtDate(new Date()) }]),
    { label: "UHID", value: patient.uhid },
    ...(admission
      ? [
          { label: "Admitted", value: fmtDate(admission.admittedAt) },
          { label: "Discharged", value: fmtDate(admission.dischargedAt) },
        ]
      : [{ label: "Visit Date", value: fmtDate(enc.startedAt) }]),
  ];

  const identity = [
    { label: "Patient Name", value: patient.name },
    { label: "Age / Sex", value: ageSex(patient.age, patient.sex) },
    { label: "UHID", value: patient.uhid },
    {
      label: admission ? "Ward / Bed" : "Encounter",
      value: admission
        ? ward
          ? `${wardLabel(ward)} · ${ctx.bedNumber ?? "–"}`
          : "–"
        : `${enc.type.toUpperCase()} · ${enc.department}`,
    },
    // The treating consultant now, deliberately: a stay is billed after
    // discharge, when its consultant can no longer change (GAP-005), so this is
    // the consultant at the time of issue (see `consultantAsOf`).
    { label: "Consultant", value: consultant.name },
    {
      label: "Payer",
      value: `${payer.name}${payer.type === "cash" ? "" : ` (${PAYER_TYPE_LABEL[payer.type] ?? payer.type})`}`,
    },
    {
      label: admission ? "Admission Date" : "Visit Date",
      value: admission ? fmtDate(admission.admittedAt) : fmtDate(enc.startedAt),
    },
    {
      label: admission ? "Discharge Date" : "Policy No.",
      value: admission ? fmtDate(admission.dischargedAt) : (ctx.policyNo ?? "–"),
    },
  ];

  let sl = 0;

  return (
    <PrintLayout
      docTitle={isFinal ? "FINAL BILL" : "PROVISIONAL BILL"}
      meta={meta}
      footerNote={
        isFinal
          ? "Computer-generated bill · no signature required."
          : "Provisional bill · not a final bill · computer-generated, no signature required."
      }
    >
      <DocFieldRow fields={identity} cols={4} />

      {!isFinal && (
        <p className="mt-2 border border-ink px-2 py-1 text-[9.5px] font-semibold leading-snug" data-provisional-bill>
          Provisional: the charges posted to this visit so far. This is not a final bill and has no bill number;
          charges may still be added or reversed before the final bill is issued at the billing counter.
        </p>
      )}

      {/* ── Line items ────────────────────────────────────────────────────── */}
      <table className="mt-3 w-full border-collapse text-[10px]">
        <thead>
          <tr className="border-y border-ink bg-surface-3 text-[9px] uppercase tracking-wide text-ink-2">
            <th className="w-[8mm] px-1.5 py-1 text-left font-semibold">Sl.</th>
            <th className="px-1.5 py-1 text-left font-semibold">Description</th>
            <th className="w-[24mm] px-1.5 py-1 text-left font-semibold">Category</th>
            <th className="w-[10mm] px-1.5 py-1 text-right font-semibold">Qty</th>
            <th className="w-[18mm] px-1.5 py-1 text-right font-semibold">Rate</th>
            <th className="w-[20mm] px-1.5 py-1 text-right font-semibold">Amount</th>
            <th className="w-[22mm] px-1.5 py-1 text-right font-semibold">Payer Share</th>
            <th className="w-[22mm] px-1.5 py-1 text-right font-semibold">Patient Share</th>
          </tr>
        </thead>
        <tbody>
          {groups.length === 0 && (
            <tr className="border-b border-line">
              <td colSpan={8} className="px-1.5 py-2 text-center text-ink-3">
                No charges have been posted against this encounter.
              </td>
            </tr>
          )}

          {groups.map((g) => (
            <Fragment key={g.category}>
              <tr className="bg-surface-2">
                <td
                  colSpan={8}
                  className="border-b border-line px-1.5 py-1 text-[9px] font-semibold uppercase tracking-wide text-ink-2"
                >
                  {g.category}
                </td>
              </tr>

              {g.lines.map((l) => {
                const reversedBy = reversed.get(l.id);
                const reverses = reversing.get(l.id);
                return (
                  <tr key={l.id} className="border-b border-line align-top">
                    <td className="tnum px-1.5 py-1 text-ink-3">{++sl}</td>
                    <td className="px-1.5 py-1">
                      {l.description}
                      {reversedBy && (
                        <span className="block text-[8.5px] text-ink-3">
                          Reversed: see Sl. {serial.get(reversedBy.reversalLineId)}
                        </span>
                      )}
                      {reverses && (
                        <span className="block text-[8.5px] text-ink-3">
                          Reverses Sl. {serial.get(reverses.lineId)} · {reverses.reason}
                        </span>
                      )}
                    </td>
                    <td className="px-1.5 py-1 text-ink-2">{l.category}</td>
                    <td className="tnum px-1.5 py-1 text-right">{l.qty}</td>
                    <td className="tnum px-1.5 py-1 text-right">{inr(l.rate)}</td>
                    <td className="tnum px-1.5 py-1 text-right font-medium">{inr(l.amount)}</td>
                    <td className="tnum px-1.5 py-1 text-right text-ink-2">{inr(l.payerShare)}</td>
                    <td className="tnum px-1.5 py-1 text-right text-ink-2">{inr(l.patientShare)}</td>
                  </tr>
                );
              })}

              <tr className="border-b border-line-2 bg-surface-2/60">
                <td />
                <td colSpan={4} className="px-1.5 py-1 text-right text-[9px] font-semibold uppercase tracking-wide text-ink-2">
                  {g.category} subtotal
                </td>
                <td className="tnum px-1.5 py-1 text-right font-semibold">{inr(g.amount)}</td>
                <td className="tnum px-1.5 py-1 text-right font-semibold">{inr(g.payerShare)}</td>
                <td className="tnum px-1.5 py-1 text-right font-semibold">{inr(g.patientShare)}</td>
              </tr>
            </Fragment>
          ))}

          {groups.length > 0 && (
            <tr className="border-y-2 border-ink">
              <td />
              <td colSpan={4} className="px-1.5 py-1.5 text-right text-[10px] font-bold uppercase tracking-wide">
                Gross Total
              </td>
              <td className="tnum px-1.5 py-1.5 text-right text-[11px] font-bold">
                {inr(summary.gross)}
              </td>
              <td className="tnum px-1.5 py-1.5 text-right text-[11px] font-bold">
                {inr(summary.payerTotal)}
              </td>
              <td className="tnum px-1.5 py-1.5 text-right text-[11px] font-bold">
                {inr(summary.patientTotal)}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* ── Settlement ────────────────────────────────────────────────────── */}
      <section className="totals-block mt-4 flex items-start justify-between gap-6">
        <div className="max-w-[88mm] text-[9.5px] leading-relaxed text-ink-2">
          <h3 className="mb-1 text-[9px] font-semibold uppercase tracking-wide text-ink-3">
            Payer Note
          </h3>
          <p>
            {payer.copayPercent >= 100 ? (
              <>
                This bill is settled directly by the patient. No insurer or corporate cover applies.
              </>
            ) : (
              <>
                Billed under <span className="font-semibold text-ink">{payer.name}</span>
                {payer.type === "cash"
                  ? ""
                  : ` (${PAYER_TYPE_LABEL[payer.type] ?? payer.type})`}
                {ctx.policyNo ? `, policy no. ${ctx.policyNo}` : ""}.{" "}
                {payer.name} bears {100 - payer.copayPercent}% of covered charges and the patient
                co-pay is {payer.copayPercent}%.
                {payer.coveredRoomRate > 0 && (
                  <>
                    {" "}
                    Room rent is covered up to {inr(payer.coveredRoomRate)} per day.
                    {singleRoomRate !== null && singleRoomRate > payer.coveredRoomRate && (
                      <>
                        {" "}
                        The patient was accommodated in a{" "}
                        {/* Named only when the bed now (or last) is the ward of that rate:
                            after a bed move the days may have been in another ward. */}
                        {ward && ward.dailyRate === singleRoomRate ? wardLabel(ward) : "higher-tariff room"} at {inr(singleRoomRate)} per
                        day, so the excess of {inr(singleRoomRate - payer.coveredRoomRate)} per day
                        for {roomDays} day{roomDays === 1 ? "" : "s"} ({" "}
                        {inr(summary.roomDifferential)}) is borne by the patient.
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </p>

          <h3 className="mb-1 mt-3 text-[9px] font-semibold uppercase tracking-wide text-ink-3">
            {isRefund ? "Refund Due in Words" : "Balance Due in Words"}
          </h3>
          <p className="font-semibold text-ink">{amountInWords(balance)}</p>
        </div>

        {/* Six steps down to one number. Rules and weight do the work — no
            tinted panel, so this prints the same on a mono laser as on colour. */}
        <div className="w-[80mm] shrink-0">
          <h3 className="mb-1 text-[9px] font-semibold uppercase tracking-wide text-ink-3">
            Settlement
          </h3>
          <dl className="text-[10px]">
            <TotalRow label="Gross Total" value={inr(summary.gross)} rule />
            {summary.payerTotal > 0 && (
              <TotalRow
                label={`Less: Covered by ${payer.name}`}
                value={`− ${inr(summary.payerTotal)}`}
              />
            )}
            <TotalRow label="Patient Share" value={inr(summary.patientTotal)} strong />
            {summary.roomDifferential > 0 && (
              <TotalRow
                label={
                  singleRoomRate !== null
                    ? `incl. Room Rent Differential (${inr(singleRoomRate)}/day less ${inr(payer.coveredRoomRate)}/day covered × ${roomDays} day${roomDays === 1 ? "" : "s"})`
                    : "incl. Room Rent Differential"
                }
                value={inr(summary.roomDifferential)}
                muted
              />
            )}
            {summary.discounts > 0 && (
              <TotalRow label="incl. Discount" value={`− ${inr(summary.discounts)}`} muted />
            )}
            {summary.advance > 0 && (
              <TotalRow label="Less: Advance (recorded at admission)" value={`− ${inr(summary.advance)}`} />
            )}
            {summary.received > 0 && <TotalRow label="Less: Paid" value={`− ${inr(summary.received)}`} />}
            {summary.refunded > 0 && <TotalRow label="Add: Refunded" value={`+ ${inr(summary.refunded)}`} />}
            <TotalRow
              label={isRefund ? "Refund Due" : "Balance Due"}
              value={inr(balance)}
              emphasis
            />
          </dl>
          <p className="mt-1 text-right text-[8.5px] leading-snug text-ink-3">
            {isRefund
              ? "Nothing further is payable; the excess is refundable to the patient."
              : balance === 0
                ? "Paid in full."
                : summary.advance > 0 || summary.received > 0
                  ? "Payable at the billing counter, net of what has been paid."
                  : "Payable at the billing counter."}
          </p>
        </div>
      </section>

      <p className="mt-4 text-[9px] leading-relaxed text-ink-3">
        Charges are billed at the tariff in force on the date of service.{" "}
        {summary.payerTotal > 0
          ? `The payer share is subject to final settlement with ${payer.name}; any amount disallowed by the payer becomes payable by the patient. Please retain this bill for insurance and reimbursement purposes.`
          : "Please retain this bill for your records and for any reimbursement claim you may raise."}
      </p>
    </PrintLayout>
  );
}

/**
 * One step of the printed settlement block.
 *
 * `rule` draws the hairline a running sum sits on, `strong` is the subtotal it
 * lands on, `muted` an indented explanation of part of the figure above, and
 * `emphasis` the terminal figure: a rule above and the accountant's double rule
 * below, which is what makes it unmistakably the last number on the bill.
 */
function TotalRow({
  label,
  value,
  strong,
  muted,
  rule,
  emphasis,
}: {
  label: string;
  value: string;
  strong?: boolean;
  muted?: boolean;
  rule?: boolean;
  emphasis?: boolean;
}) {
  if (emphasis) {
    return (
      <div className="mt-1.5 border-t-2 border-ink pt-1">
        <div className="flex items-baseline justify-between gap-3 pb-1">
          <dt className="text-[10.5px] font-bold uppercase leading-tight tracking-[0.05em] text-ink">
            {label}
          </dt>
          <dd className="tnum whitespace-nowrap text-[13.5px] font-bold leading-none text-ink">
            {value}
          </dd>
        </div>
        {/* Double rule — ink only, no fill for a printer to lay down. */}
        <div className="border-t border-ink" />
        <div className="mt-[1.5px] border-t border-ink" />
      </div>
    );
  }

  return (
    <div
      className={[
        "flex items-baseline justify-between gap-3",
        muted ? "pb-[3px]" : "py-[3px]",
        rule ? "border-b border-line" : "",
        strong ? "border-t border-ink" : "",
      ].join(" ")}
    >
      <dt
        className={[
          muted ? "pl-2.5 text-[8.5px] leading-snug text-ink-3" : "text-ink-2",
          strong ? "text-[10.5px] font-semibold text-ink" : "",
        ].join(" ")}
      >
        {label}
      </dt>
      <dd
        className={[
          "tnum whitespace-nowrap",
          muted ? "text-[8.5px] text-ink-3" : "",
          strong ? "text-[11.5px] font-semibold text-ink" : "",
        ].join(" ")}
      >
        {value}
      </dd>
    </div>
  );
}
