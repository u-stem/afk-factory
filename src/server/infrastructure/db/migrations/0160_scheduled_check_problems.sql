CREATE TABLE `scheduled_check_problems` (
	`id` text PRIMARY KEY NOT NULL,
	`repository_id` text NOT NULL,
	`name` text NOT NULL,
	`work_item_id` text,
	`fingerprint` text NOT NULL,
	`added_at` integer NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`repository_id`) REFERENCES `repositories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `scheduled_check_problems_repository_name_idx` ON `scheduled_check_problems` (`repository_id`,`name`);--> statement-breakpoint
CREATE INDEX `scheduled_check_problems_work_item_id_idx` ON `scheduled_check_problems` (`work_item_id`);