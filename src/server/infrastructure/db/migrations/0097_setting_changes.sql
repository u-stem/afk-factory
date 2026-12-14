CREATE TABLE `setting_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scope` text NOT NULL,
	`target_id` text,
	`target_label` text,
	`key` text NOT NULL,
	`before` text,
	`after` text,
	`changed_at` integer NOT NULL,
	`actor` text NOT NULL,
	`entry` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `setting_changes_changed_at_idx` ON `setting_changes` (`changed_at`);