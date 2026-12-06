ALTER TABLE `repositories` ADD `ci_actions_enabled` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `held_sha` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `held_at` integer;--> statement-breakpoint
ALTER TABLE `runs` ADD `push_allowed_sha` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `push_allowed_at` integer;