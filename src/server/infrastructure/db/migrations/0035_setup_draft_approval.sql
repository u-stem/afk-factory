ALTER TABLE `runs` ADD `setup_draft` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `setup_version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `runs` ADD `setup_approval` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `setup_notice` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `setup_verification` text;