CREATE TABLE `scheduled_check_results` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`repository_id` text NOT NULL,
	`name` text NOT NULL,
	`outcome` text NOT NULL,
	`reason` text,
	`finished_at` integer NOT NULL,
	`work_item_id` text,
	FOREIGN KEY (`repository_id`) REFERENCES `repositories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `scheduled_check_results_repository_name_idx` ON `scheduled_check_results` (`repository_id`,`name`);--> statement-breakpoint
CREATE INDEX `scheduled_check_results_work_item_id_idx` ON `scheduled_check_results` (`work_item_id`);--> statement-breakpoint
ALTER TABLE `scheduled_checks` ADD `open_result_id` integer;