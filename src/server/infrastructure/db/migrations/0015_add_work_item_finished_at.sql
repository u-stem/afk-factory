ALTER TABLE `work_items` ADD `finished_at` integer;--> statement-breakpoint
CREATE INDEX `work_items_finished_at_idx` ON `work_items` (`finished_at`);