import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";

/**
 * A record or screen that does not exist (a stale link, a mistyped id). The
 * shell stays in place; "/" sends each role to its own landing page.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <Panel className="w-full max-w-[520px]" bodyClassName="p-0">
        <EmptyState
          icon={<FileQuestion aria-hidden />}
          title="This page could not be found"
          message="The record may have been removed, or the link is out of date. Search for the patient, or return to your workspace."
          action={
            <Link href="/" className={buttonVariants({ variant: "secondary" })}>
              Back to my workspace
            </Link>
          }
        />
      </Panel>
    </div>
  );
}
