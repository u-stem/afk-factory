ALTER TABLE `runs` ADD `merge_commit_sha` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `post_merge_ci` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `reverted_at` integer;