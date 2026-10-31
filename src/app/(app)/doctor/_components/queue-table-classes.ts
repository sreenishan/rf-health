/**
 * The OPD Queue's one responsive structure, as class lists: a named re-export
 * of the shared copy (`@/components/queue-table-classes`, promoted in Wave 3,
 * WAVE-PLAN section 5), which the nurse's OPD queue and the casualty board
 * use too, so the three queues switch to a table at the same card width
 * (660px since Batch 8). The "A / B" pieces (SECOND, STATUS_SLOT, TH_PAIR) are
 * imported from the shared file directly.
 */
export { CELL, LABELLED, ROW, TABLE_MODE, TH } from "@/components/queue-table-classes";
