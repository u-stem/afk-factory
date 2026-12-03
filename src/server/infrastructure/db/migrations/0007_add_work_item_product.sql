ALTER TABLE `work_items` ADD `product_id` text REFERENCES products(id);--> statement-breakpoint
CREATE INDEX `work_items_product_id_idx` ON `work_items` (`product_id`);