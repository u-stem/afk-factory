CREATE TABLE `work_item_status_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`work_item_id` text NOT NULL,
	`from_status` text NOT NULL,
	`to_status` text NOT NULL,
	`changed_at` integer NOT NULL,
	`run_id` text,
	`reason` text NOT NULL,
	`actor` text NOT NULL,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `work_item_status_changes_work_item_id_idx` ON `work_item_status_changes` (`work_item_id`);--> statement-breakpoint
CREATE INDEX `work_item_status_changes_run_id_idx` ON `work_item_status_changes` (`run_id`);