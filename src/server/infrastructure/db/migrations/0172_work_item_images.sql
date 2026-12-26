CREATE TABLE `work_item_image_failures` (
	`work_item_id` text NOT NULL,
	`reason` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`work_item_id`, `reason`),
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `work_item_images` (
	`id` text PRIMARY KEY NOT NULL,
	`work_item_id` text NOT NULL,
	`position` integer NOT NULL,
	`media_type` text NOT NULL,
	`byte_size` integer NOT NULL,
	`created_at` integer NOT NULL,
	`source_url` text,
	`data` blob NOT NULL,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `work_item_images_work_item_id_idx` ON `work_item_images` (`work_item_id`);