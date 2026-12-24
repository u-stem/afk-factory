CREATE TABLE `scheduled_check_cleanups` (
	`attempt_id` text PRIMARY KEY NOT NULL,
	`repository` text NOT NULL
);
