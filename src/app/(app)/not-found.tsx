import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { StatusScreen } from "@/components/status-screen";

/**
 * A record or screen that does not exist (a stale link, a mistyped id). The
 * shell stays in place; "/" sends each role to its own landing page. Drawn on
 * the shared StatusScreen (UI-25): the title is the screen's one h1 (it was
 * the empty state's h3), in the neutral tone.
 */
export default function NotFound() {
  return (
    <StatusScreen
      icon={<FileQuestion strokeWidth={1.75} />}
      title="This page could not be found"
      message="The record may have been removed, or the link is out of date. Search for the patient, or return to your workspace."
      actions={
        <Link href="/" className={buttonVariants()}>
          Back to my workspace
        </Link>
      }
    />
  );
}
