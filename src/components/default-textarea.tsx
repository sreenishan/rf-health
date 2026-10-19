"use client";

import { useState } from "react";
import { Textarea } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/**
 * A textarea that starts with a standard text the user is expected to check
 * (the radiology Technique, UI-03). Until it is edited it sits on a warn-soft
 * ground, so the default reads as a default to confirm, not as something
 * already checked; once changed it looks like any other field. The value sent
 * is exactly what is in the box, as before.
 */
export function DefaultTextarea({
  defaultValue,
  className,
  ...props
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "defaultValue" | "value" | "onChange"> & {
  defaultValue: string;
}) {
  const [edited, setEdited] = useState(false);
  return (
    <Textarea
      {...props}
      defaultValue={defaultValue}
      data-default={edited ? undefined : "unedited"}
      onChange={(e) => setEdited(e.currentTarget.value !== defaultValue)}
      className={cn(!edited && "border-warn-border bg-warn-soft", className)}
    />
  );
}
