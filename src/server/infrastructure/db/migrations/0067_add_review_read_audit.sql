ALTER TABLE `pull_request_reviews` ADD `reads_started` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_audited` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_total` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pull_request_reviews` ADD `reads_unconfined` integer DEFAULT 0 NOT NULL;