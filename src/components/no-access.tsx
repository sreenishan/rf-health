import Link from "next/link";
import { ShieldX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

/** Shown in place of a screen the signed-in role may not open. */
export function NoAccess({ roleLabel, home }: { roleLabel: string; home: string }) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <div className="w-full max-w-[460px] rounded-[12px] border border-line bg-white px-[28px] py-[32px] text-center shadow-[var(--shadow-card)]">
        <div className="mx-auto mb-[16px] flex h-[48px] w-[48px] items-center justify-center rounded-[12px] border border-warn-border bg-warn-soft text-warn">
          <ShieldX size={22} strokeWidth={1.75} />
        </div>
        <h1 className="text-[16px] font-semibold text-ink">No access to this screen</h1>
        <p className="mt-[6px] text-[13px] leading-[20px] text-ink-3">
          The {roleLabel} role cannot open this page. Ask an administrator if you need it.
        </p>
        <div className="mt-[20px]">
          <Link href={home} className={buttonVariants()}>
            Go to my workspace
          </Link>
        </div>
      </div>
    </div>
  );
}
