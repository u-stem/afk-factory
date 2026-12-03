CREATE TABLE `factory_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`auto_run` integer NOT NULL,
	`time_limit_minutes` integer NOT NULL,
	`budget_usd` real NOT NULL,
	`usage_threshold_percent` integer NOT NULL,
	`review_backlog_limit` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`work_item_id` text NOT NULL,
	`attempt` integer NOT NULL,
	`repository` text NOT NULL,
	`branch` text NOT NULL,
	`start_sha` text,
	`phase` text NOT NULL,
	`fix_count` integer NOT NULL,
	`result` text NOT NULL,
	`failure_kind` text,
	`failure_detail` text,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`active_ms` integer NOT NULL,
	`cost_usd` real NOT NULL,
	`session_id` text,
	`pr_number` integer,
	`pr_url` text,
	`extensions` text,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `runs_work_item_id_idx` ON `runs` (`work_item_id`);