PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_scheduled_check_problems` (
	`id` text PRIMARY KEY NOT NULL,
	`repository_id` text,
	`former_product_id` text,
	`former_github_id` text,
	`former_full_name` text,
	`name` text NOT NULL,
	`work_item_id` text,
	`fingerprint` text NOT NULL,
	`added_at` integer NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`repository_id`) REFERENCES `repositories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`former_product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_scheduled_check_problems`("id", "repository_id", "former_product_id", "former_github_id", "former_full_name", "name", "work_item_id", "fingerprint", "added_at", "resolved_at") SELECT "id", "repository_id", "former_product_id", "former_github_id", "former_full_name", "name", "work_item_id", "fingerprint", "added_at", "resolved_at" FROM `scheduled_check_problems`;--> statement-breakpoint
DROP TABLE `scheduled_check_problems`;--> statement-breakpoint
ALTER TABLE `__new_scheduled_check_problems` RENAME TO `scheduled_check_problems`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `scheduled_check_problems_repository_name_idx` ON `scheduled_check_problems` (`repository_id`,`name`);--> statement-breakpoint
CREATE INDEX `scheduled_check_problems_work_item_id_idx` ON `scheduled_check_problems` (`work_item_id`);--> statement-breakpoint
CREATE INDEX `scheduled_check_problems_former_product_id_idx` ON `scheduled_check_problems` (`former_product_id`);