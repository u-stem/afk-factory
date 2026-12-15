CREATE TABLE `design_redos` (
	`run_id` text PRIMARY KEY NOT NULL,
	`previous_run_id` text NOT NULL,
	`note` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`previous_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `design_redos_previous_run_id_unique` ON `design_redos` (`previous_run_id`);