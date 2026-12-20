CREATE TABLE `away_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`start_tag` text,
	`start_commit` text,
	`first_change_id` integer NOT NULL,
	`auto_run_change_id` integer,
	`turns_at_start` text NOT NULL,
	`costs_at_start` text NOT NULL,
	`ended_at` integer,
	`last_change_id` integer,
	`end_tag` text,
	`end_commit` text,
	`turns` text,
	`work_ms` integer,
	`cost_usd` real,
	`limited_ms` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `away_periods_open_unique` ON `away_periods` ((1)) WHERE "away_periods"."ended_at" is null;--> statement-breakpoint
CREATE INDEX `away_periods_ended_at_idx` ON `away_periods` (`ended_at`);