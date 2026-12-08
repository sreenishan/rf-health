/**
 * Hospital Operations module constants: Laundry Management and Housekeeping
 * Management. These parallel src/lib/constants.ts but are kept separate to
 * respect the freeze on that file.
 */

export const OPS_ROLE_LABEL: Record<string, string> = {
  laundry_supervisor: "Laundry Supervisor",
  laundry_staff: "Laundry Staff",
  housekeeping_supervisor: "Housekeeping Supervisor",
  housekeeping_staff: "Housekeeping Staff",
};

/* ── Laundry ──────────────────────────────────────────────────────────────── */

export const LINEN_ITEM_TYPES = [
  "Bed Sheets",
  "Pillow Covers",
  "Blankets",
  "Patient Gowns",
  "Surgical Drapes",
  "Towels",
  "Draw Sheets",
  "ICU Sheets",
  "OT Linen",
  "Other",
] as const;
export type LinenItemType = (typeof LINEN_ITEM_TYPES)[number];

export const LAUNDRY_REQUEST_STATUS = {
  requested: "Requested",
  collected: "Collected",
  sorting: "Sorting",
  washing: "Washing",
  drying: "Drying",
  folding: "Folding",
  quality_check: "Quality Check",
  storage: "In Storage",
  distributed: "Distributed",
} as const;
export type LaundryRequestStatus = keyof typeof LAUNDRY_REQUEST_STATUS;

export const LAUNDRY_REQUEST_STATUS_ORDER: LaundryRequestStatus[] = [
  "requested",
  "collected",
  "sorting",
  "washing",
  "drying",
  "folding",
  "quality_check",
  "storage",
  "distributed",
];

export const LAUNDRY_BATCH_STATUS = {
  open: "Open",
  washing: "Washing",
  drying: "Drying",
  folding: "Folding",
  quality_check: "Quality Check",
  stored: "Stored",
} as const;
export type LaundryBatchStatus = keyof typeof LAUNDRY_BATCH_STATUS;

export const LAUNDRY_STATUS_TONE: Record<LaundryRequestStatus, "neutral" | "info" | "warn" | "ok" | "done"> = {
  requested: "neutral",
  collected: "info",
  sorting: "info",
  washing: "info",
  drying: "info",
  folding: "warn",
  quality_check: "warn",
  storage: "ok",
  distributed: "done",
};

/* ── Housekeeping ─────────────────────────────────────────────────────────── */

export const HK_LOCATION_TYPES = [
  { value: "ward", label: "Ward" },
  { value: "icu", label: "ICU" },
  { value: "ot", label: "Operation Theatre" },
  { value: "room", label: "Patient Room" },
  { value: "washroom", label: "Washroom" },
  { value: "corridor", label: "Corridor" },
  { value: "common_area", label: "Common Area" },
  { value: "other", label: "Other" },
] as const;
export const HK_LOCATION_TYPE_LABEL: Record<string, string> = Object.fromEntries(HK_LOCATION_TYPES.map((t) => [t.value, t.label]));

export const HK_TASK_TYPES = [
  { value: "routine", label: "Routine Cleaning" },
  { value: "deep_cleaning", label: "Deep Cleaning" },
  { value: "disinfection", label: "Disinfection" },
  { value: "terminal_cleaning", label: "Terminal Cleaning" },
] as const;
export const HK_TASK_TYPE_LABEL: Record<string, string> = Object.fromEntries(HK_TASK_TYPES.map((t) => [t.value, t.label]));

export const HK_TASK_STATUS = {
  scheduled: "Scheduled",
  assigned: "Assigned",
  started: "Started",
  paused: "Paused",
  checklist_done: "Checklist Done",
  verified: "Verified",
  completed: "Completed",
} as const;
export type HkTaskStatus = keyof typeof HK_TASK_STATUS;

export const HK_TASK_STATUS_TONE: Record<HkTaskStatus, "neutral" | "info" | "warn" | "ok" | "done"> = {
  scheduled: "neutral",
  assigned: "info",
  started: "info",
  paused: "warn",
  checklist_done: "warn",
  verified: "ok",
  completed: "done",
};

export const HK_REQUEST_TYPES = [
  { value: "spot_clean", label: "Spot Clean" },
  { value: "full_clean", label: "Full Room Clean" },
  { value: "disinfection", label: "Disinfection" },
  { value: "waste_removal", label: "Waste Removal" },
  { value: "other", label: "Other" },
] as const;
export const HK_REQUEST_TYPE_LABEL: Record<string, string> = Object.fromEntries(HK_REQUEST_TYPES.map((t) => [t.value, t.label]));

export const HK_REQUEST_STATUS = {
  open: "Open",
  assigned: "Assigned",
  completed: "Completed",
  rejected: "Rejected",
} as const;
export type HkRequestStatus = keyof typeof HK_REQUEST_STATUS;

export const PRIORITY_TONE: Record<string, "neutral" | "warn" | "critical"> = {
  normal: "neutral",
  high: "warn",
  urgent: "critical",
};

/** Default checklist items for each task type. */
export const DEFAULT_CHECKLIST: Record<string, string[]> = {
  routine: [
    "Sweep and mop the floor",
    "Wipe surfaces and equipment",
    "Empty waste bins",
    "Clean and sanitise washbasin",
    "Replace used linen",
    "Replenish consumables (soap, paper)",
    "Disinfect high-touch points (switches, handles)",
  ],
  deep_cleaning: [
    "Remove all furniture and equipment",
    "Scrub floor with detergent",
    "Clean walls and ceiling vents",
    "Disinfect all surfaces",
    "Clean behind and under furniture",
    "Steam clean mattresses",
    "Replace curtains and drapes",
    "Final mop with phenyl",
    "Restore furniture",
    "Supervisor sign-off",
  ],
  disinfection: [
    "Wear full PPE",
    "Apply approved disinfectant to all surfaces",
    "Disinfect walls (1 metre up)",
    "Disinfect floor",
    "Allow contact time (10 minutes)",
    "Wipe excess with clean cloth",
    "Dispose PPE safely",
    "Air the room for 30 minutes",
    "Supervisor sign-off",
  ],
  terminal_cleaning: [
    "Remove all patient items",
    "Discard single-use items",
    "Remove curtains for laundering",
    "Terminal disinfection of all surfaces",
    "Clean medical equipment",
    "Replace bed linen",
    "Final inspection",
    "Supervisor sign-off",
  ],
};
