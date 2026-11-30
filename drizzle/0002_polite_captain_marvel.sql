CREATE TABLE `notification` (
	`id` text PRIMARY KEY NOT NULL,
	`staff_id` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`body` text,
	`href` text,
	`read_at` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notification_staff_read_idx` ON `notification` (`staff_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notification_created_idx` ON `notification` (`created_at`);--> statement-breakpoint
CREATE TABLE `open_shift_interest` (
	`id` text PRIMARY KEY NOT NULL,
	`open_shift_id` text NOT NULL,
	`staff_id` text NOT NULL,
	`note` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`open_shift_id`) REFERENCES `open_shift`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `open_shift_interest_unique_idx` ON `open_shift_interest` (`open_shift_id`,`staff_id`);--> statement-breakpoint
CREATE INDEX `open_shift_interest_staff_idx` ON `open_shift_interest` (`staff_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`staff_id` text,
	`password_hash` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_idx` ON `user` (`email`);--> statement-breakpoint
ALTER TABLE `census_band` ADD `required_rns_night` integer;--> statement-breakpoint
ALTER TABLE `census_band` ADD `required_lpns_night` integer;--> statement-breakpoint
ALTER TABLE `census_band` ADD `required_cnas_night` integer;--> statement-breakpoint
ALTER TABLE `scenario` ADD `offered` integer;--> statement-breakpoint
ALTER TABLE `scenario` ADD `not_offered_reason` text;--> statement-breakpoint
ALTER TABLE `staff` ADD `hourly_rate` real;