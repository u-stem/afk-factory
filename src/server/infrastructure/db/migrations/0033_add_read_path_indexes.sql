CREATE INDEX `repository_preparations_github_id_created_at_idx` ON `repository_preparations` (`github_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `runs_result_started_at_idx` ON `runs` (`result`,`started_at`,`id`);--> statement-breakpoint
CREATE INDEX `work_items_status_idx` ON `work_items` (`status`);