CREATE TABLE `run_launches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` text NOT NULL,
	`label` text NOT NULL,
	`claude_code_version` text,
	`initialized_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `run_launches_run_id_idx` ON `run_launches` (`run_id`);