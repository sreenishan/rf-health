import { Lock } from "lucide-react";
import { Notice } from "@/components/ui/notice";
import { cn } from "@/lib/utils";

/** What a locked form says on the public demo (the server's refusal says the same, @/lib/public-demo). */
export const PUBLIC_DEMO_LOCKED_NOTE =
  "This is a public demo: user, password, sign-in and hospital settings cannot be changed here.";

/**
 * Shown above a form the public demo locks (HMS_PUBLIC_DEMO=1: Users & Roles,
 * the hospital profile, the sign-in mode, My Account's password), whose fields
 * are then disabled (LockedFieldset), so nobody fills it in only to be
 * refused. The server's refusal (refuseOnPublicDemo) is the real guard.
 */
export function PublicDemoLockNotice({ className }: { className?: string }) {
  return (
    <Notice tone="info" icon={Lock} title="Locked on the public demo" data-public-demo-locked className={className}>
      <p className="mt-[2px]">{PUBLIC_DEMO_LOCKED_NOTE}</p>
    </Notice>
  );
}

/**
 * A form's fields and buttons, disabled together while `locked` (a disabled
 * fieldset disables every control inside it, before any script runs). No box
 * of its own: the form lays out as before.
 */
export function LockedFieldset({ locked, children, className }: { locked: boolean; children: React.ReactNode; className?: string }) {
  return (
    <fieldset disabled={locked} data-public-demo-fieldset={locked ? "locked" : undefined} className={cn("m-0 min-w-0 border-0 p-0", className)}>
      {children}
    </fieldset>
  );
}
