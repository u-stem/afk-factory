CREATE TABLE `pre_pr_later_resolutions` (
	`run_id` text NOT NULL,
	`head_sha` text NOT NULL,
	`finding` integer NOT NULL,
	`commit_sha` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`run_id`, `head_sha`, `finding`),
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
