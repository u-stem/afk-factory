ALTER TABLE `github_posts` ADD `resolve_state` text;--> statement-breakpoint
ALTER TABLE `github_posts` ADD `resolve_reason` text;--> statement-breakpoint
ALTER TABLE `github_posts` ADD `resolve_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `github_posts` ADD `resolve_updated_at` integer;