"use client";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { advanceLaundryRequest } from "@/app/actions/laundry";
import { LAUNDRY_REQUEST_STATUS_ORDER, LAUNDRY_REQUEST_STATUS } from "@/lib/ops-constants";

const NEXT_LABEL: Partial<Record<string, string>> = {
  requested: "Collect",
  collected: "Sort",
  sorting: "Wash",
  washing: "Dry",
  drying: "Fold",
  folding: "QC",
  quality_check: "Store",
  storage: "Distribute",
};

export function AdvanceRequestBtn({ id, status }: { id: number; status: string }) {
  const [pending, startTransition] = useTransition();

  const idx = LAUNDRY_REQUEST_STATUS_ORDER.indexOf(status as never);
  const nextStatus = LAUNDRY_REQUEST_STATUS_ORDER[idx + 1] as string | undefined;

  if (!nextStatus) return null;

  const label = NEXT_LABEL[status] ?? LAUNDRY_REQUEST_STATUS[nextStatus as keyof typeof LAUNDRY_REQUEST_STATUS] ?? nextStatus;

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => startTransition(() => advanceLaundryRequest(id, nextStatus))}
    >
      {pending ? "…" : label}
    </Button>
  );
}
