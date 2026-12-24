CREATE TABLE `run_design_refutations` (
	`run_id` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`draft` text NOT NULL,
	`draft_cost_usd` real NOT NULL,
	`draft_active_ms` integer NOT NULL,
	`objections` text,
	`dropped` text,
	`outcome` text,
	`reason` text,
	`answer_stop` text,
	`cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
