CREATE TABLE `work_item_split_children` (
	`child_id` text PRIMARY KEY NOT NULL,
	`parent_id` text NOT NULL,
	`order` integer NOT NULL,
	`depends_on` text NOT NULL,
	`criteria` text NOT NULL,
	FOREIGN KEY (`child_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parent_id`) REFERENCES `work_item_splits`(`parent_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `work_item_split_children_parent_id_idx` ON `work_item_split_children` (`parent_id`);--> statement-breakpoint
CREATE TABLE `work_item_splits` (
	`parent_id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`approved_digest` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `work_item_splits_run_id_idx` ON `work_item_splits` (`run_id`);