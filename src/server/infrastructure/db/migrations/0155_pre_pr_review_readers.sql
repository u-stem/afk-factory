CREATE TABLE `pre_pr_review_coordinations` (
	`run_id` text NOT NULL,
	`head_sha` text NOT NULL,
	`outcome` text NOT NULL,
	`reason` text,
	`dropped` text,
	`merged` text,
	`cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	PRIMARY KEY(`run_id`, `head_sha`),
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `pre_pr_review_readers` (
	`run_id` text NOT NULL,
	`head_sha` text NOT NULL,
	`reader_index` integer NOT NULL,
	`aspects` text NOT NULL,
	`outcome` text,
	`reason` text,
	`report` text,
	`cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`run_id`, `head_sha`, `reader_index`),
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
