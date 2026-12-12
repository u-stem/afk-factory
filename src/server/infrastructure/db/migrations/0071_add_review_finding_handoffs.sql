CREATE TABLE `review_finding_handoffs` (
	`entry_id` text PRIMARY KEY NOT NULL,
	`review_run_id` text,
	`finding_index` integer NOT NULL,
	`reviewed_head_sha` text NOT NULL,
	`severity` text NOT NULL,
	`path` text,
	`line` integer,
	`title` text NOT NULL,
	FOREIGN KEY (`entry_id`) REFERENCES `change_request_entries`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`review_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_finding_handoffs_run_finding_unique` ON `review_finding_handoffs` (`review_run_id`,`finding_index`);--> statement-breakpoint
CREATE TABLE `review_handoffs` (
	`run_id` text PRIMARY KEY NOT NULL,
	`outcome` text NOT NULL,
	`finding_count` integer NOT NULL,
	`decided_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `factory_settings` ADD `review_finding_fix` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `runs` ADD `repository_id` text;--> statement-breakpoint
CREATE INDEX `runs_pr_number_idx` ON `runs` (`pr_number`);