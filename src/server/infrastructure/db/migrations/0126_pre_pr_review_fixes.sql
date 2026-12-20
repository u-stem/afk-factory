CREATE TABLE `pre_pr_review_fixes` (
	`run_id` text NOT NULL,
	`head_sha` text NOT NULL,
	`state` text NOT NULL,
	`outcome` text,
	`reason` text,
	`fixed_head_sha` text,
	`findings` text,
	`cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`run_id`, `head_sha`),
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
