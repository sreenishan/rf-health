CREATE TABLE `appointment` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`patient_id` integer NOT NULL,
	`consultant_id` integer NOT NULL,
	`department` text NOT NULL,
	`slot_at` integer NOT NULL,
	`status` text DEFAULT 'booked' NOT NULL,
	`reason` text,
	`encounter_id` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`patient_id`) REFERENCES `patient`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`consultant_id`) REFERENCES `consultant`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `claim` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`payer_id` integer NOT NULL,
	`claim_no` text NOT NULL,
	`claimed_amount` integer NOT NULL,
	`settled_amount` integer,
	`disallowed_amount` integer,
	`status` text DEFAULT 'submitted' NOT NULL,
	`submitted_at` integer NOT NULL,
	`settled_at` integer,
	`remarks` text,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payer_id`) REFERENCES `payer`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `dispense` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`prescription_id` integer,
	`drug_id` integer NOT NULL,
	`batch_id` integer,
	`qty` integer NOT NULL,
	`rate` integer NOT NULL,
	`amount` integer NOT NULL,
	`dispensed_at` integer NOT NULL,
	`dispensed_by` integer,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`prescription_id`) REFERENCES `prescription`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`drug_id`) REFERENCES `drug`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`batch_id`) REFERENCES `drug_batch`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dispensed_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `drug` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`form` text NOT NULL,
	`strength` text,
	`unit_rate` integer NOT NULL,
	`reorder_level` integer DEFAULT 0 NOT NULL,
	`schedule_class` text
);
--> statement-breakpoint
CREATE TABLE `drug_batch` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`drug_id` integer NOT NULL,
	`batch_no` text NOT NULL,
	`expiry_at` integer NOT NULL,
	`qty_on_hand` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`drug_id`) REFERENCES `drug`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `encounter_diagnosis` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`icd_code_id` integer NOT NULL,
	`diagnosis_type` text DEFAULT 'primary' NOT NULL,
	`coded_at` integer NOT NULL,
	`coded_by` integer,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`icd_code_id`) REFERENCES `icd_code`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`coded_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `icd_code` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`title` text NOT NULL,
	`chapter` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `icd_code_code_unique` ON `icd_code` (`code`);--> statement-breakpoint
CREATE TABLE `lab_result` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`lab_order_id` integer NOT NULL,
	`analyte` text NOT NULL,
	`value` text NOT NULL,
	`unit` text,
	`ref_range` text,
	`flag` text DEFAULT 'normal' NOT NULL,
	`entered_at` integer NOT NULL,
	`entered_by` integer,
	`validated_at` integer,
	`validated_by` integer,
	FOREIGN KEY (`lab_order_id`) REFERENCES `lab_order`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entered_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`validated_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `lab_sample` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`lab_order_id` integer NOT NULL,
	`sample_no` text NOT NULL,
	`specimen` text NOT NULL,
	`collected_at` integer NOT NULL,
	`collected_by` integer,
	FOREIGN KEY (`lab_order_id`) REFERENCES `lab_order`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`collected_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `preauth` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`payer_id` integer NOT NULL,
	`request_no` text NOT NULL,
	`diagnosis` text NOT NULL,
	`estimated_amount` integer NOT NULL,
	`approved_amount` integer,
	`status` text DEFAULT 'requested' NOT NULL,
	`requested_at` integer NOT NULL,
	`decided_at` integer,
	`remarks` text,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payer_id`) REFERENCES `payer`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `radiology_order` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`study_name` text NOT NULL,
	`modality` text NOT NULL,
	`rate` integer NOT NULL,
	`clinical_history` text,
	`ordered_at` integer NOT NULL,
	`status` text DEFAULT 'ordered' NOT NULL,
	`performed_at` integer,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `radiology_report` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`radiology_order_id` integer NOT NULL,
	`technique` text,
	`findings` text NOT NULL,
	`impression` text NOT NULL,
	`reported_at` integer NOT NULL,
	`reported_by` integer,
	FOREIGN KEY (`radiology_order_id`) REFERENCES `radiology_order`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reported_by`) REFERENCES `consultant`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `triage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`level` text NOT NULL,
	`complaint` text NOT NULL,
	`arrival_mode` text,
	`arrived_at` integer NOT NULL,
	`triaged_by` integer,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`triaged_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ward_indent` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ward_id` integer NOT NULL,
	`drug_id` integer NOT NULL,
	`qty_requested` integer NOT NULL,
	`qty_issued` integer,
	`status` text DEFAULT 'requested' NOT NULL,
	`requested_at` integer NOT NULL,
	`issued_at` integer,
	FOREIGN KEY (`ward_id`) REFERENCES `ward`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`drug_id`) REFERENCES `drug`(`id`) ON UPDATE no action ON DELETE no action
);
