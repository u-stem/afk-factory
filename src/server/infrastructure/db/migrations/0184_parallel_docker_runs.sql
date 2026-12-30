ALTER TABLE `factory_settings` ADD `parallel_docker_runs` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `run_sandboxes` ADD `shared_by` integer DEFAULT 1 NOT NULL;