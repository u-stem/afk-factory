ALTER TABLE `repository_preparations` ADD `approval` text;--> statement-breakpoint
ALTER TABLE `repository_preparations` ADD `verified_sha` text;--> statement-breakpoint
ALTER TABLE `repository_preparations` ADD `commit_sha` text;--> statement-breakpoint
ALTER TABLE `repository_preparations` ADD `verification` text;--> statement-breakpoint
ALTER TABLE `repository_preparations` ADD `notice` text;--> statement-breakpoint
ALTER TABLE `repository_preparations` ADD `branch` text;--> statement-breakpoint
ALTER TABLE `repository_preparations` ADD `pr_number` integer;--> statement-breakpoint
ALTER TABLE `repository_preparations` ADD `pr_url` text;