CREATE TABLE `run_design_mockups` (
	`run_id` text PRIMARY KEY NOT NULL,
	`outcome` text NOT NULL,
	`reason` text,
	`html` text,
	`open_points` text,
	`digest` text,
	`cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
