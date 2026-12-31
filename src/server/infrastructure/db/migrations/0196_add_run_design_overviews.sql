CREATE TABLE `run_design_overviews` (
	`run_id` text PRIMARY KEY NOT NULL,
	`overview` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
