CREATE TABLE `work_item_overviews` (
	`work_item_id` text PRIMARY KEY NOT NULL,
	`description_digest` text NOT NULL,
	`overview` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
