CREATE TABLE `pull_request_review_replies` (
	`github_node_id` text PRIMARY KEY NOT NULL,
	`pull_request_id` text NOT NULL,
	`review_comment_id` text NOT NULL,
	`disposition` text NOT NULL,
	`reason` text,
	`review_id` text,
	`author_login` text,
	`author_is_viewer` integer NOT NULL,
	`body` text,
	`path` text,
	`line` integer,
	`created_at` integer NOT NULL,
	`seen_at` integer NOT NULL,
	FOREIGN KEY (`pull_request_id`) REFERENCES `github_pull_requests`(`github_node_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`review_id`) REFERENCES `pull_request_reviews`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `pull_request_review_replies_pull_request_id_idx` ON `pull_request_review_replies` (`pull_request_id`);--> statement-breakpoint
CREATE INDEX `pull_request_review_replies_review_id_idx` ON `pull_request_review_replies` (`review_id`);--> statement-breakpoint
ALTER TABLE `github_pull_requests` ADD `rereview_trigger` text;--> statement-breakpoint
ALTER TABLE `github_pull_requests` ADD `relabel_pending_at` integer;--> statement-breakpoint
ALTER TABLE `github_pull_requests` ADD `relabel_head_sha` text;