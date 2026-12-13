ALTER TABLE `github_issues` ADD `changes_seen_at` integer;--> statement-breakpoint
ALTER TABLE `github_issues` ADD `body_edited_at` integer;--> statement-breakpoint
ALTER TABLE `github_issues` ADD `new_comment_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `github_issues` ADD `latest_comment_at` integer;