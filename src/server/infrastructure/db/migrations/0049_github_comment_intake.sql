CREATE TABLE `comment_intake` (
	`id` integer PRIMARY KEY NOT NULL,
	`enabled_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `github_comments` (
	`kind` text NOT NULL,
	`github_node_id` text NOT NULL,
	`origin_run_id` text NOT NULL,
	`disposition` text NOT NULL,
	`seen_at` integer NOT NULL,
	PRIMARY KEY(`kind`, `github_node_id`),
	FOREIGN KEY (`origin_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `github_comments_origin_run_id_idx` ON `github_comments` (`origin_run_id`);--> statement-breakpoint
ALTER TABLE `runs` ADD `pushed_sha` text;