import "server-only";
import { SUBMISSION_FIELD, newSubmissionToken } from "@/lib/submission-token";

/**
 * The one-time token of a form (GAP-057): put it inside every form whose
 * action claims one (see @/lib/submission). A server component, so a fresh
 * token is drawn on the server each time the form is rendered; the action
 * re-renders its screen after every submission, so the next entry carries a
 * new one, while the same rendered form sent twice writes once.
 */
export function SubmissionToken() {
  return <input type="hidden" name={SUBMISSION_FIELD} value={newSubmissionToken()} />;
}
