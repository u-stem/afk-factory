CREATE TABLE `repository_preparations` (
	`id` text PRIMARY KEY NOT NULL,
	`github_id` text,
	`full_name` text NOT NULL,
	`trigger` text NOT NULL,
	`state` text NOT NULL,
	`version` integer NOT NULL,
	`draft` text,
	`base_sha` text,
	`session_id` text,
	`cost_usd` real,
	`active_ms` integer NOT NULL,
	`failure_kind` text,
	`failure_detail` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`finished_at` integer
);
