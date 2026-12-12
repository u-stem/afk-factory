CREATE TABLE `improvement_proposals` (
	`work_item_id` text PRIMARY KEY NOT NULL,
	`repository` text NOT NULL,
	`failure_kind` text NOT NULL,
	`failed_check` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
