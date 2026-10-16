import Link from "next/link";
import { Panel } from "@/components/ui/panel";
import { CRITICAL_WINDOW_HOURS, amendedValueText, criticalValueText, type CriticalOrder } from "../../lab/_lib/queries";
import { StageBadge } from "../../lab/_lib/ui";
import { AmendedBadge } from "@/components/result-corrections";
import { ago } from "../_lib/format";
import { PanelLink, QuietLine, SectionTitle, TextLink } from "./ui";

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
    <Panel
      bodyClassName="p-0"
      title={
        <SectionTitle
          title="Critical results"
          note={`last ${CRITICAL_WINDOW_HOURS} hours · ${orders.length} ${orders.length === 1 ? "order" : "orders"} · ${unreleased} not yet released`}
        />
      }
      actions={<PanelLink href={LIST}>All critical results</PanelLink>}
    >
      {orders.length === 0 ? (
        <QuietLine>No critical value in the last {CRITICAL_WINDOW_HOURS} hours.</QuietLine>
      ) : (
        <ul className="divide-y divide-line">
          {orders.slice(0, SHOWN).map((o) => (
            <li key={o.orderId}>
              <Link
                href={`/lab/results/${o.orderId}`}
                className="focus-inset grid grid-cols-[minmax(0,1fr)_auto] gap-[12px] px-[20px] py-[10px] hover:bg-surface-3"
              >
                <span className="min-w-0">
                  <span className="block break-words text-[12.5px] font-medium text-critical tnum">
                    {o.values.map((v) => (v.amended ? amendedValueText(v) : criticalValueText(v))).join(" · ")}
                  </span>
                  <span className="mt-[2px] block break-words text-[12px] text-ink-3">
                    {o.testName} · {o.patientName} · {o.uhid}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-[4px] text-right">
                  <StageBadge stage={o.released ? "validated" : "resulted"} />
                  {o.amended && <AmendedBadge />}
                  <span className="text-[12px] text-ink-3 tnum">{ago(now, o.at)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {orders.length > SHOWN && (
        <p className="border-t border-line px-[20px] py-[10px] text-[12.5px]">
          <TextLink href={LIST}>and {orders.length - SHOWN} more</TextLink>
        </p>
      )}
    </Panel>
  );
}
