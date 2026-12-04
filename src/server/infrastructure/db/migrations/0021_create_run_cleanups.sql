CREATE TABLE `run_cleanups` (
	`run_id` text PRIMARY KEY NOT NULL,
	`repository` text NOT NULL,
	`branch` text NOT NULL,
	`remove_run_folder` integer NOT NULL,
	`due_at` integer NOT NULL
);
