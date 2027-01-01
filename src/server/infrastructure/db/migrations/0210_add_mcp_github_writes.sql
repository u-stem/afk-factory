ALTER TABLE `factory_settings` ADD `mcp_github_writes` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `github_issue_closures` ADD `entry` text;--> statement-breakpoint
ALTER TABLE `github_issue_leftovers` ADD `kept_entry` text;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `post_requested_entry` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `close_entry` text;