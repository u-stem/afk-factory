ALTER TABLE `work_items` ADD `caused_by_work_item_id` text REFERENCES work_items(id);--> statement-breakpoint
CREATE INDEX `work_items_caused_by_idx` ON `work_items` (`caused_by_work_item_id`);