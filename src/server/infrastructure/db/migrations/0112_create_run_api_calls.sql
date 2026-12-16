CREATE TABLE `run_api_calls` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` text NOT NULL,
	`launch_key` text NOT NULL,
	`sequence` integer NOT NULL,
	`kind` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`model` text,
	`query_source` text,
	`agent_id` text,
	`cost_usd_micros` integer,
	`input_tokens` integer,
	`output_tokens` integer,
	`cache_read_tokens` integer,
	`cache_creation_tokens` integer,
	`context_window_size` integer,
	`duration_ms` integer,
	`status_code` integer,
	`error_type` text,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `run_api_calls_run_id_idx` ON `run_api_calls` (`run_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `run_api_calls_launch_sequence_unique` ON `run_api_calls` (`launch_key`,`sequence`);--> statement-breakpoint
ALTER TABLE `run_launches` ADD `telemetry_key` text;