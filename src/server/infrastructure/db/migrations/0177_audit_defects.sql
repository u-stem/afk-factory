CREATE TABLE `audit_defects` (
	`number` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`work_item_id` text NOT NULL,
	`severity` text NOT NULL,
	`treatment` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`reference_lines` text NOT NULL,
	`fix_work_item_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fix_work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_defects_work_item_id_idx` ON `audit_defects` (`work_item_id`);--> statement-breakpoint
CREATE INDEX `audit_defects_fix_work_item_id_idx` ON `audit_defects` (`fix_work_item_id`);