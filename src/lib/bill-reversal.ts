import type { EncounterStatus } from "@/lib/constants";

/**
 * When a charge line can be reversed (GAP-010, an owner-approved exception to
 * forward-only; see docs/CONVENTIONS.md and `reverseBillLine`).
 *
 * Pure: no database and no server-only imports, so the pure specs use it too.
 * @/lib/billing re-exports it for the screens and the server action.
 */

const STATUS_BILLED: EncounterStatus = "billed";

/**
 * Can a charge line on this visit be reversed now? Only while its final bill is
 * voided: the visit is not billed and at least one bill on it was voided. The
 * screen offers Reverse on exactly these visits and reverseBillLine refuses
 * every other.
 */
export function reversalOpen(status: string, voidCount: number): boolean {
  return status !== STATUS_BILLED && voidCount > 0;
}
