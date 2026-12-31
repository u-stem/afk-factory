CREATE TABLE `run_screenshots` (
	`run_id` text PRIMARY KEY NOT NULL,
	`head_sha` text NOT NULL,
	`state` text NOT NULL,
	`outcome` text,
	`reason` text,
	`mockup_run_id` text NOT NULL,
	`mockup_approved` integer NOT NULL,
	`screens` text,
	`needs_restore` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
