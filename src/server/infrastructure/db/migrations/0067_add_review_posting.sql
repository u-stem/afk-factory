CREATE TABLE `pull_request_review_comments` (
	`github_node_id` text PRIMARY KEY NOT NULL,
	`post_id` text NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `pull_request_review_posts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `pull_request_review_comments_post_id_idx` ON `pull_request_review_comments` (`post_id`);--> statement-breakpoint
CREATE TABLE `pull_request_review_posts` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`state` text NOT NULL,
	`reason` text,
	`attempts` integer NOT NULL,
	`draft` integer NOT NULL,
	`github_review_id` integer,
	`github_node_id` text,
	`review_url` text,
	`status_state` text,
	`comments_read` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `pull_request_reviews`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pull_request_review_posts_review_id_unique` ON `pull_request_review_posts` (`review_id`);--> statement-breakpoint
CREATE TABLE `review_posting` (
	`id` integer PRIMARY KEY NOT NULL,
	`enabled_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `factory_settings` ADD `pull_request_review_posting` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `factory_settings` ADD `review_mention` text DEFAULT 'self' NOT NULL;--> statement-breakpoint
ALTER TABLE `factory_settings` ADD `review_draft` text DEFAULT 'others' NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_started` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_audited` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_total` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_matched` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_outside` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_unconfirmed` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_unknown` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `draft_policy` text DEFAULT 'others' NOT NULL;