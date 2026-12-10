CREATE TABLE `input_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`work_item_id` text NOT NULL,
	`run_id` text NOT NULL,
	`failure_kind` text NOT NULL,
	`facts` text NOT NULL,
	`agent_message` text,
	`agent_message_truncated` integer NOT NULL,
	`asked_at` integer NOT NULL,
	`note` text,
	`answered_at` integer,
	`continuation_run_id` text,
	`closed_at` integer,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`continuation_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `input_requests_work_item_id_idx` ON `input_requests` (`work_item_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `input_requests_run_id_unique` ON `input_requests` (`run_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `input_requests_continuation_run_id_unique` ON `input_requests` (`continuation_run_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `input_requests_open_work_item_unique` ON `input_requests` (`work_item_id`) WHERE ("input_requests"."continuation_run_id" is null and "input_requests"."closed_at" is null);--> statement-breakpoint
ALTER TABLE `runs` ADD `continues_run_id` text REFERENCES runs(id);--> statement-breakpoint
CREATE INDEX `runs_continues_run_id_idx` ON `runs` (`continues_run_id`);