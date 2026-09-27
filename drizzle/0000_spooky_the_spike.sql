CREATE TABLE `admission` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`admitted_at` integer NOT NULL,
	`discharged_at` integer,
	`admission_type` text NOT NULL,
	`attendant_name` text,
	`attendant_phone` text,
	`discharge_type` text,
	`advance_amount` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `app_user` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`consultant_id` integer,
	FOREIGN KEY (`consultant_id`) REFERENCES `consultant`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `bed` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ward_id` integer NOT NULL,
	`bed_number` text NOT NULL,
	`status` text DEFAULT 'vacant' NOT NULL,
	FOREIGN KEY (`ward_id`) REFERENCES `ward`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `bed_occupancy` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`admission_id` integer NOT NULL,
	`bed_id` integer NOT NULL,
	`from_ts` integer NOT NULL,
	`to_ts` integer,
	FOREIGN KEY (`admission_id`) REFERENCES `admission`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bed_id`) REFERENCES `bed`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `bill_line` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`category` text NOT NULL,
	`description` text NOT NULL,
	`qty` integer DEFAULT 1 NOT NULL,
	`rate` integer NOT NULL,
	`amount` integer NOT NULL,
	`payer_share` integer DEFAULT 0 NOT NULL,
	`patient_share` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `bill_posting` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	`bill_line_id` integer NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_line_id`) REFERENCES `bill_line`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `clinical_note` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`template_key` text NOT NULL,
	`payload` text NOT NULL,
	`authored_by` integer,
	`created_at` integer NOT NULL,
	`signed` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`authored_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `consultant` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`qualification` text NOT NULL,
	`reg_no` text NOT NULL,
	`department` text NOT NULL,
	`photo_url` text
);
--> statement-breakpoint
CREATE TABLE `encounter` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`patient_id` integer NOT NULL,
	`type` text NOT NULL,
	`department` text NOT NULL,
	`consultant_id` integer NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`status` text NOT NULL,
	FOREIGN KEY (`patient_id`) REFERENCES `patient`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`consultant_id`) REFERENCES `consultant`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `encounter_payer` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`payer_id` integer NOT NULL,
	`policy_no` text,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payer_id`) REFERENCES `payer`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `hospital_profile` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`address` text NOT NULL,
	`phone` text NOT NULL,
	`email` text NOT NULL,
	`logo_url` text,
	`reg_no` text NOT NULL,
	`gstin` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab_order` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`test_name` text NOT NULL,
	`rate` integer NOT NULL,
	`ordered_at` integer NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `nursing_note` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`admission_id` integer NOT NULL,
	`note` text NOT NULL,
	`shift` text NOT NULL,
	`recorded_at` integer NOT NULL,
	FOREIGN KEY (`admission_id`) REFERENCES `admission`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `patient` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uhid` text NOT NULL,
	`name` text NOT NULL,
	`age` integer NOT NULL,
	`sex` text NOT NULL,
	`phone` text NOT NULL,
	`address` text NOT NULL,
	`blood_group` text,
	`allergies` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `patient_uhid_unique` ON `patient` (`uhid`);--> statement-breakpoint
CREATE TABLE `payer` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`copay_percent` integer DEFAULT 0 NOT NULL,
	`covered_room_rate` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `prescription` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`drug_name` text NOT NULL,
	`dose` text NOT NULL,
	`frequency` text NOT NULL,
	`duration` text NOT NULL,
	`quantity` integer NOT NULL,
	`ordered_at` integer NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `service` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`rate` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `vitals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`encounter_id` integer NOT NULL,
	`bp` text,
	`pulse` text,
	`temp` text,
	`spo2` text,
	`weight` text,
	`recorded_at` integer NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ward` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`room_type` text NOT NULL,
	`daily_rate` integer NOT NULL
);
