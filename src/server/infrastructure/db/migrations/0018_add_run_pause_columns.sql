ALTER TABLE `runs` ADD `pause_reason` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `paused_at` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `resume_at` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `resume_requested_at` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `paused_ms` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `runs` ADD `default_branch` text;