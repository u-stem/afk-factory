CREATE TABLE `run_recordings` (
	`run_id` text PRIMARY KEY NOT NULL,
	`head_sha` text NOT NULL,
	`state` text NOT NULL,
	`outcome` text,
	`reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
