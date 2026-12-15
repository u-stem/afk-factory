CREATE TABLE `requirements_redos` (
	`run_id` text PRIMARY KEY NOT NULL,
	`previous_run_id` text NOT NULL,
	`note` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`previous_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `requirements_redos_previous_run_id_unique` ON `requirements_redos` (`previous_run_id`);--> statement-breakpoint
CREATE TABLE `run_requirements` (
	`run_id` text PRIMARY KEY NOT NULL,
	`requirements` text NOT NULL,
	`digest` text NOT NULL,
	`cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	`approved_at` integer,
	`approved_digest` text,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
