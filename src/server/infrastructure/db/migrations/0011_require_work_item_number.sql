PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_work_items` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`description` text NOT NULL,
	`position` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`product_id` text,
	`number` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_work_items`("id", "title", "kind", "description", "position", "status", "created_at", "updated_at", "deleted_at", "product_id", "number") SELECT "id", "title", "kind", "description", "position", "status", "created_at", "updated_at", "deleted_at", "product_id", "number" FROM `work_items`;--> statement-breakpoint
DROP TABLE `work_items`;--> statement-breakpoint
ALTER TABLE `__new_work_items` RENAME TO `work_items`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `work_items_number_unique` ON `work_items` (`number`);--> statement-breakpoint
CREATE INDEX `work_items_product_id_idx` ON `work_items` (`product_id`);