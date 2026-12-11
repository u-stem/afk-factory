ALTER TABLE `factory_settings` ADD `pull_request_review_posting` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `factory_settings` ADD `review_mention` text DEFAULT 'self' NOT NULL;--> statement-breakpoint
ALTER TABLE `factory_settings` ADD `review_draft_for_others` integer DEFAULT true NOT NULL;