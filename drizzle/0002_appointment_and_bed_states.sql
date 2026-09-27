ALTER TABLE `appointment` ADD `cancel_reason` text;--> statement-breakpoint
ALTER TABLE `appointment` ADD `status_at` integer;--> statement-breakpoint
ALTER TABLE `bed` ADD `status_note` text;--> statement-breakpoint
ALTER TABLE `bed` ADD `status_since` integer;--> statement-breakpoint
ALTER TABLE `bed` ADD `reserved_encounter_id` integer REFERENCES encounter(id);