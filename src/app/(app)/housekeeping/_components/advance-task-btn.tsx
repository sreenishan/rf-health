"use client";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { updateHkTaskStatus } from "@/app/actions/housekeeping";

type TaskStatus = "scheduled" | "assigned" | "started" | "paused" | "checklist_done" | "verified" | "completed";

function transitions(status: TaskStatus): { toStatus: TaskStatus; label: string }[] {
  switch (status) {
    case "scheduled":
    case "assigned":
      return [{ toStatus: "started", label: "Start" }];
    case "started":
      return [
        { toStatus: "paused", label: "Pause" },
        { toStatus: "checklist_done", label: "Done" },
      ];
    case "paused":
      return [{ toStatus: "started", label: "Resume" }];
    case "checklist_done":
    case "verified":
      return [{ toStatus: "completed", label: "Complete" }];
    default:
      return [];
  }
}

export function AdvanceTaskBtn({ id, status }: { id: number; status: string }) {
  const [pending, startTransition] = useTransition();
  const steps = transitions(status as TaskStatus);
  if (steps.length === 0) return null;

  return (
    <div className="flex gap-[6px]">
      {steps.map(({ toStatus, label }) => (
        <Button
          key={toStatus}
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => startTransition(() => updateHkTaskStatus(id, toStatus))}
        >
          {pending ? "…" : label}
        </Button>
      ))}
    </div>
  );
}
