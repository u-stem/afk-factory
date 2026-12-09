ALTER TABLE `runs` ADD `origin_run_id` text REFERENCES runs(id);--> statement-breakpoint
ALTER TABLE `runs` ADD `base_sha` text;--> statement-breakpoint
CREATE INDEX `runs_origin_run_id_idx` ON `runs` (`origin_run_id`);