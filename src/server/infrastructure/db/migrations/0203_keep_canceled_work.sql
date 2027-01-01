ALTER TABLE `factory_settings` ADD `canceled_work_days` integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE `run_cleanups` ADD `after_cancel` integer DEFAULT false NOT NULL;