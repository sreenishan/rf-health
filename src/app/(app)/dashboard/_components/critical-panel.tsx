import Link from "next/link";
import { AlertOctagon, CircleCheck } from "lucide-react";
import { CRITICAL_WINDOW_HOURS, amendedValueText, criticalValueText, type CriticalOrder } from "../../lab/_lib/queries";
import { StageBadge } from "../../lab/_lib/ui";
import { AmendedBadge } from "@/components/result-corrections";
import { ago } from "../_lib/format";
import { CardHeader, DashCard, DashEmpty, PanelLink, TextLink } from "./ui";

/**
 * Critical results of the last 48 hours: the lab orders the critical results
 * list shows, newest first, each value exactly as it stands. Read from
 * the same facts as Needs Attention, so the two never differ. A value
 * corrected or amended to a critical one counts from that moment, an
 * amended order is marked Amended, and an amended value shows the value first
 * released ("… (originally 170)").
 */

const SHOWN = 5;
const LIST = "/lab/results?flag=critical";

export function CriticalPanel({ orders, now }: { orders: CriticalOrder[]; now: Date }) {
  const unreleased = orders.filter((o) => !o.released).length;
  return (
    <DashCard aria-labelledby="critical-panel-title">
      <CardHeader
        id="critical-panel-title"
        title="Critical results"
        note={`last ${CRITICAL_WINDOW_HOURS} hours · ${orders.length} ${orders.length === 1 ? "order" : "orders"} · ${unreleased} not yet released`}
        action={<PanelLink href={LIST}>All critical results</PanelLink>}
      />
      {orders.length === 0 ? (
        <DashEmpty icon={<CircleCheck />} title={`No critical value in the last ${CRITICAL_WINDOW_HOURS} hours.`} />
      ) : (
        <ul className="divide-y divide-line">
          {orders.slice(0, SHOWN).map((o) => (
            <li key={o.orderId}>
              <Link
                href={`/lab/results/${o.orderId}`}
                className="focus-inset grid grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-x-[10px] px-gutter-sm py-[12px] motion-safe:transition-colors duration-150 hover:bg-surface-3 active:bg-surface-2 sm:px-gutter"
              >
                <AlertOctagon size={15} strokeWidth={2} aria-hidden className="mt-[2px] text-critical" />
                <span className="min-w-0">
                  <span className="block break-words text-body font-semibold text-critical tnum">
                    <span className="sr-only">Critical value: </span>
                    {o.values.map((v) => (v.amended ? amendedValueText(v) : criticalValueText(v))).join(" · ")}
                  </span>
                  <span className="mt-[2px] block break-words text-label text-ink-3">
                    <span className="font-medium text-ink-2">{o.testName}</span> · {o.patientName} · {o.uhid}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-[4px] text-right">
                  <StageBadge stage={o.released ? "validated" : "resulted"} />
                  {o.amended && <AmendedBadge />}
                  <span className="whitespace-nowrap text-micro text-ink-3 tnum">{ago(now, o.at)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {orders.length > SHOWN && (
        <p className="border-t border-line px-gutter-sm py-[10px] text-label sm:px-gutter">
          <TextLink href={LIST}>and {orders.length - SHOWN} more</TextLink>
        </p>
      )}
    </DashCard>
  );
}
