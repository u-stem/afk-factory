CREATE TABLE `github_posts` (
	`id` text PRIMARY KEY NOT NULL,
	`change_request_id` text NOT NULL,
	`entry_id` text,
	`state` text NOT NULL,
	`reason` text,
	`attempts` integer NOT NULL,
	`comment_node_id` text,
	`comment_url` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`change_request_id`) REFERENCES `change_requests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entry_id`) REFERENCES `change_request_entries`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `github_posts_change_request_id_idx` ON `github_posts` (`change_request_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `github_posts_entry_id_unique` ON `github_posts` (`entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `github_posts_notice_unique` ON `github_posts` (`change_request_id`) WHERE "github_posts"."entry_id" is null;