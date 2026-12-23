CREATE TABLE `github_issue_leftovers` (
	`github_node_id` text PRIMARY KEY NOT NULL,
	`open_seen_at` integer,
	`unreadable_at` integer,
	`closed_seen_at` integer,
	FOREIGN KEY (`github_node_id`) REFERENCES `github_issues`(`github_node_id`) ON UPDATE no action ON DELETE no action
);
