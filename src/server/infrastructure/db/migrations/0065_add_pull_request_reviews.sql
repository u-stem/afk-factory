CREATE TABLE `github_pull_requests` (
	`github_node_id` text PRIMARY KEY NOT NULL,
	`repository_full_name` text NOT NULL,
	`repository_github_id` text NOT NULL,
	`number` integer NOT NULL,
	`url` text NOT NULL,
	`trigger` text NOT NULL,
	`triggered_at` integer,
	`head_sha_at_label` text,
	`disposition` text NOT NULL,
	`decline_reason` text,
	`work_item_id` text,
	`decided_at` integer NOT NULL,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_pull_requests_work_item_id_unique` ON `github_pull_requests` (`work_item_id`);--> statement-breakpoint
CREATE TABLE `pull_request_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`github_node_id` text NOT NULL,
	`run_id` text NOT NULL,
	`head_sha` text NOT NULL,
	`viewer_login` text NOT NULL,
	`config_sha` text NOT NULL,
	`mode` text NOT NULL,
	`trigger` text NOT NULL,
	`executed` integer DEFAULT false NOT NULL,
	`stop_reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`github_node_id`) REFERENCES `github_pull_requests`(`github_node_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pull_request_reviews_run_id_unique` ON `pull_request_reviews` (`run_id`);--> statement-breakpoint
CREATE INDEX `pull_request_reviews_github_node_id_idx` ON `pull_request_reviews` (`github_node_id`);--> statement-breakpoint
ALTER TABLE `runs` ADD `review_report` text;