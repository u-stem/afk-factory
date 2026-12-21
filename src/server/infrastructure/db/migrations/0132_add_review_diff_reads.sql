ALTER TABLE `pull_request_reviews` ADD `changes` text;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `diff_read_files` text DEFAULT '[]' NOT NULL;