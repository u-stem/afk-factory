CREATE TABLE `change_request_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`change_request_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`github_node_id` text,
	`github_database_id` integer,
	`thread_node_id` text,
	`path` text,
	`line` integer,
	`original_line` integer,
	`start_line` integer,
	`diff_hunk` text,
	`commit_oid` text,
	`outdated` integer,
	`commented_at` integer,
	`reply_kind` text,
	`reply_body` text,
	`replied_at` integer,
	FOREIGN KEY (`change_request_id`) REFERENCES `change_requests`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `change_request_entries_change_request_id_idx` ON `change_request_entries` (`change_request_id`);