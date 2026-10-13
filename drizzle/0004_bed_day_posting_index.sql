-- Data fix. The billing code identifies a stay's bed-days as "<occupancy>:<i>"
-- with i counted from 0, but the demo seed posted them as 1 … days. On seeded
-- bills "Day 1" therefore looked unposted (and the last day looked like an
-- extra), so voiding and re-issuing such a bill either stopped on a phantom
-- outstanding charge or, if that "Day 1" was posted, charged a day twice.
--
-- Shift seed-made bed-day postings down by one. They are recognised two ways:
-- their bill line is the seed's single combined room-rent line ("<ward> · Bed
-- <n>"), whereas the app writes one line per day ("Room Rent · <ward> · Day
-- <n>"); and their occupancy has no day-0 posting. Two steps so the unique
-- index on (encounter, kind, source id) never sees a transient clash.
UPDATE "bill_posting" p
SET "source_id" = 'reindex:' || p."source_id"
FROM "bill_line" l
WHERE p."source_kind" = 'bed_day'
  AND l."id" = p."bill_line_id"
  AND l."description" NOT LIKE '% · Day %'
  AND NOT EXISTS (
    SELECT 1 FROM "bill_posting" z
    WHERE z."source_kind" = 'bed_day'
      AND z."encounter_id" = p."encounter_id"
      AND z."source_id" = split_part(p."source_id", ':', 1) || ':0'
  );--> statement-breakpoint
UPDATE "bill_posting"
SET "source_id" = split_part("source_id", ':', 2) || ':' || (split_part("source_id", ':', 3)::int - 1)
WHERE "source_kind" = 'bed_day' AND "source_id" LIKE 'reindex:%';
