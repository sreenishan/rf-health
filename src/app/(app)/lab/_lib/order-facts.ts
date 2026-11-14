import { orderLocations } from "@/lib/order-location";
import { orderedByText } from "@/lib/investigation-stage";
import { consultantsOfRecord } from "@/lib/stay-movements";
import type { LabRow } from "./queries";

/**
 * Who asked for each listed test and where its patient is (hospital feedback
 * round 1, 1.2a and 1.2b; owner, 13 Nov 2026: on every lab list), read once for
 * the rows of a list: "Ordered by Dr X" when the ordering doctor's login is on
 * the order, else "Consultant Dr Y", the consultant treating the patient when it
 * was ordered (never whoever treats them now); and the ward and bed, OPD,
 * Casualty or Discharged (orderLocations). The same words Pending Samples uses.
 */
export async function labOrderFacts(rows: readonly LabRow[]): Promise<{
  askedBy: (r: LabRow) => string;
  location: (r: LabRow) => string;
}> {
  const encounters = rows.map((r) => r.encounter);
  const [locations, consultantAt] = await Promise.all([orderLocations(encounters), consultantsOfRecord(encounters)]);
  return {
    askedBy: (r) => orderedByText(r.orderedByName, (consultantAt(r.encounter, r.order.orderedAt) ?? r.consultant).name),
    location: (r) => locations.get(r.encounter.id) ?? "",
  };
}
