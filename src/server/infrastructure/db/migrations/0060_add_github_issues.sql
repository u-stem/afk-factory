CREATE TABLE `github_issues` (
	`github_node_id` text PRIMARY KEY NOT NULL,
	`repository_full_name` text NOT NULL,
	`repository_github_id` text NOT NULL,
	`number` integer NOT NULL,
	`url` text NOT NULL,
	`disposition` text NOT NULL,
	`decline_reason` text,
	`labeled_at` integer,
	`work_item_id` text,
	`decided_at` integer NOT NULL,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_issues_work_item_id_unique` ON `github_issues` (`work_item_id`);