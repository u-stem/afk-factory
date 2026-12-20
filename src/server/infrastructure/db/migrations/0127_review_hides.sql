ALTER TABLE `pull_request_review_posts` ADD `hide_state` text;--> statement-breakpoint
ALTER TABLE `pull_request_review_posts` ADD `hide_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_review_posts` ADD `hide_updated_at` integer;