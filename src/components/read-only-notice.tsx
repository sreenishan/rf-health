import { Eye } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Said at the top of a clinical screen to a signed-in role that reads it but
 * records nothing on it: the administrator (owner decision D-09, option B:
 * clinical records are authored by clinical roles only). The forms the role
 * may not send are not offered at all (canAct), so this line says why the
 * screen holds only the record. Renders nothing when `show` is false.
 */
export function ReadOnlyNotice({
  show,
  children = "Read only. Clinical records are written by the clinical roles; sign in as one to record here.",
  className = "mb-[16px]",
}: {
  show: boolean;
  children?: React.ReactNode;
  className?: string;
}) {
  if (!show) return null;
  return (
    <p
      role="note"
      data-read-only-notice
      className={cn(
        "flex items-start gap-[10px] rounded-[12px] border border-line bg-surface-3 px-[16px] py-[12px] text-[13px] leading-[19px] text-ink-2",
        className
      )}
    >
      <Eye size={16} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0 text-ink-3" />
      <span>{children}</span>
    </p>
  );
}
