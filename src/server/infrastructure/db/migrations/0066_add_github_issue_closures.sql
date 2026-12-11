CREATE TABLE `github_issue_closures` (
	`github_node_id` text PRIMARY KEY NOT NULL,
	`requested_at` integer NOT NULL,
	`commented_at` integer,
	`closed_at` integer,
	`gave_up_at` integer,
	FOREIGN KEY (`github_node_id`) REFERENCES `github_issues`(`github_node_id`) ON UPDATE no action ON DELETE no action
);
