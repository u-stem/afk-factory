CREATE TABLE `change_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`work_item_id` text NOT NULL,
	`origin_run_id` text NOT NULL,
	`source` text NOT NULL,
	`findings` text NOT NULL,
	`requested_at` integer NOT NULL,
	`run_id` text,
	`withdrawn_at` integer,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`origin_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `change_requests_work_item_id_idx` ON `change_requests` (`work_item_id`);--> statement-breakpoint
CREATE INDEX `change_requests_origin_run_id_idx` ON `change_requests` (`origin_run_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `change_requests_run_id_unique` ON `change_requests` (`run_id`);