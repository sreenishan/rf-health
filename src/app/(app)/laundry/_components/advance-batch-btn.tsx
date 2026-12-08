"use client";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { advanceLaundryBatch } from "@/app/actions/laundry";

const BATCH_ORDER = ["open", "washing", "drying", "folding", "quality_check", "stored"] as const;
type BatchStatus = (typeof BATCH_ORDER)[number];

const NEXT_LABEL: Partial<Record<BatchStatus, string>> = {
  open: "Start Wash",
  washing: "Drying",
  drying: "Folding",
  folding: "QC",
  quality_check: "Store",
};

export function AdvanceBatchBtn({ id, status }: { id: number; status: string }) {
  const [pending, startTransition] = useTransition();

  const idx = BATCH_ORDER.indexOf(status as BatchStatus);
  const nextStatus = BATCH_ORDER[idx + 1] as BatchStatus | undefined;

  if (!nextStatus) return null;

  const label = NEXT_LABEL[status as BatchStatus] ?? nextStatus;

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => startTransition(() => advanceLaundryBatch(id, nextStatus))}
    >
      {pending ? "…" : label}
    </Button>
  );
}
