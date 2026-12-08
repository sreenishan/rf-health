"use client";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { updateHkRequestStatus } from "@/app/actions/housekeeping";

type ReqStatus = "open" | "assigned" | "completed" | "rejected";

function transitions(status: ReqStatus): { toStatus: ReqStatus; label: string; variant?: "danger-outline" }[] {
  switch (status) {
    case "open":
      return [
        { toStatus: "assigned", label: "Assign" },
        { toStatus: "rejected", label: "Reject", variant: "danger-outline" },
      ];
    case "assigned":
      return [
        { toStatus: "completed", label: "Complete" },
        { toStatus: "rejected", label: "Reject", variant: "danger-outline" },
      ];
    default:
      return [];
  }
}

export function AdvanceHkRequestBtn({ id, status }: { id: number; status: string }) {
  const [pending, startTransition] = useTransition();
  const steps = transitions(status as ReqStatus);
  if (steps.length === 0) return null;

  return (
    <div className="flex gap-[6px]">
      {steps.map(({ toStatus, label, variant }) => (
        <Button
          key={toStatus}
          variant={variant ?? "outline"}
          size="sm"
          disabled={pending}
          onClick={() => startTransition(() => updateHkRequestStatus(id, toStatus))}
        >
          {pending ? "…" : label}
        </Button>
      ))}
    </div>
  );
}
