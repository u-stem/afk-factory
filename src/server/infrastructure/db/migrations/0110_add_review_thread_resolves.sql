CREATE TABLE `pull_request_review_thread_resolves` (
	`review_id` text NOT NULL,
	`finding_index` integer NOT NULL,
	`previous_review_id` text NOT NULL,
	`state` text NOT NULL,
	`reason` text,
	`attempts` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`review_id`, `finding_index`),
	FOREIGN KEY (`review_id`) REFERENCES `pull_request_reviews`(`id`) ON UPDATE no action ON DELETE no action
);
