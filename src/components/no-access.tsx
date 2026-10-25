import Link from "next/link";
import { ShieldX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { StatusScreen } from "@/components/status-screen";

/**
 * Shown in place of a screen the signed-in role may not open (the /no-access
 * page, and the shell's own refusal in place). Drawn on the shared
 * StatusScreen (UI-25): one h1, the warn tone.
 */
export function NoAccess({ roleLabel, home }: { roleLabel: string; home: string }) {
  return (
    <StatusScreen
      tone="warn"
      icon={<ShieldX strokeWidth={1.75} />}
      title="No access to this screen"
      message={<>The {roleLabel} role cannot open this page. Ask an administrator if you need it.</>}
      actions={
        <Link href={home} className={buttonVariants()}>
          Go to my workspace
        </Link>
      }
    />
  );
}
