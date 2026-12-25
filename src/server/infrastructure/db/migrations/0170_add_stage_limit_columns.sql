ALTER TABLE `factory_settings` ADD `limit_overrides` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `limit_stop` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `fix_stage_spent` text;