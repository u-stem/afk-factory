CREATE TABLE `audits` (
	`work_item_id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`merge_commit_sha` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audits_run_id_unique` ON `audits` (`run_id`);--> statement-breakpoint
ALTER TABLE `factory_settings` ADD `merged_audit` integer DEFAULT false NOT NULL;