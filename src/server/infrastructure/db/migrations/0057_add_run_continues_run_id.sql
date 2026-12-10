ALTER TABLE `runs` ADD `continues_run_id` text REFERENCES runs(id);--> statement-breakpoint
CREATE INDEX `runs_continues_run_id_idx` ON `runs` (`continues_run_id`);