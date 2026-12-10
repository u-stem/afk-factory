CREATE TABLE `github_issue_notices` (
	`github_node_id` text NOT NULL,
	`reason` text NOT NULL,
	`noticed_at` integer NOT NULL,
	PRIMARY KEY(`github_node_id`, `reason`),
	FOREIGN KEY (`github_node_id`) REFERENCES `github_issues`(`github_node_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `github_issues` ADD `added_notice_at` integer;--> statement-breakpoint
ALTER TABLE `github_issues` ADD `decline_notice_due` integer DEFAULT false NOT NULL;