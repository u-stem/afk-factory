ALTER TABLE `github_issues` ADD `declined_by_viewer` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `github_issues` ADD `notice_reason` text;