CREATE TABLE `audit_proposal_work_items` (
	`work_item_id` text PRIMARY KEY NOT NULL,
	`proposal_number` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`proposal_number`) REFERENCES `audit_proposals`(`number`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_proposal_work_items_proposal_number_idx` ON `audit_proposal_work_items` (`proposal_number`);