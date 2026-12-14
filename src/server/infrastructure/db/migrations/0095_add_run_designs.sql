CREATE TABLE `run_designs` (
	`run_id` text PRIMARY KEY NOT NULL,
	`design` text NOT NULL,
	`digest` text NOT NULL,
	`cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
