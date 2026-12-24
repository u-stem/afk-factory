CREATE TABLE `ci_repairs` (
	`id` text PRIMARY KEY NOT NULL,
	`work_item_id` text NOT NULL,
	`origin_run_id` text NOT NULL,
	`head_sha` text NOT NULL,
	`state` text NOT NULL,
	`cause` text,
	`reason` text,
	`rerun_job_ids` text,
	`rerun_at` integer,
	`change_request_id` text,
	`detected_at` integer NOT NULL,
	`diagnosed_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`origin_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`change_request_id`) REFERENCES `change_requests`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ci_repairs_work_item_id_idx` ON `ci_repairs` (`work_item_id`);--> statement-breakpoint
CREATE INDEX `ci_repairs_change_request_id_idx` ON `ci_repairs` (`change_request_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ci_repairs_origin_run_id_head_sha_unique` ON `ci_repairs` (`origin_run_id`,`head_sha`);