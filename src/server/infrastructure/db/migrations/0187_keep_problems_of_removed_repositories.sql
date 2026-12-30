ALTER TABLE `scheduled_check_problems` ADD `former_product_id` text REFERENCES products(id);--> statement-breakpoint
ALTER TABLE `scheduled_check_problems` ADD `former_github_id` text;--> statement-breakpoint
ALTER TABLE `scheduled_check_problems` ADD `former_full_name` text;--> statement-breakpoint
CREATE INDEX `scheduled_check_problems_former_product_id_idx` ON `scheduled_check_problems` (`former_product_id`);