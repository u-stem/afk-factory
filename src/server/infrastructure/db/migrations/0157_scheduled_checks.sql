CREATE TABLE `scheduled_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`repository_id` text NOT NULL,
	`name` text NOT NULL,
	`enabled` integer NOT NULL,
	`approved_command` text NOT NULL,
	`cadence` text NOT NULL,
	`weekday` integer,
	`month_day` integer,
	`minute_of_day` integer NOT NULL,
	`pass_gh_login` integer NOT NULL,
	`next_due_at` integer,
	`requested_at` integer,
	`retry_at` integer,
	`network_attempts` integer DEFAULT 0 NOT NULL,
	`running_attempt_id` text,
	`running_since` integer,
	`interruptions` integer DEFAULT 0 NOT NULL,
	`last_finished_at` integer,
	`last_outcome` text,
	`last_reason` text,
	`unverified_rounds` integer DEFAULT 0 NOT NULL,
	`blocked_by` text,
	`blocked_since` integer,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`repository_id`) REFERENCES `repositories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `scheduled_checks_product_id_idx` ON `scheduled_checks` (`product_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `scheduled_checks_repository_name_unique` ON `scheduled_checks` (`repository_id`,`name`);