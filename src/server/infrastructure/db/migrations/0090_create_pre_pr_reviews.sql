CREATE TABLE `pre_pr_reviews` (
	`run_id` text NOT NULL,
	`head_sha` text NOT NULL,
	`outcome` text NOT NULL,
	`reason` text,
	`report` text,
	`cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	`outside_read_count` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`run_id`, `head_sha`),
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
