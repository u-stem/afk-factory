CREATE TABLE `run_sessions` (
	`run_id` text NOT NULL,
	`role` text NOT NULL,
	`session_id` text,
	`cost_usd` real NOT NULL,
	`settled_cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	PRIMARY KEY(`run_id`, `role`),
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
