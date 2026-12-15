CREATE TABLE `audit_proposal_sightings` (
	`work_item_id` text NOT NULL,
	`finding_index` integer NOT NULL,
	`proposal_number` integer NOT NULL,
	`severity` text NOT NULL,
	`fix_target` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`work_item_id`, `finding_index`),
	FOREIGN KEY (`work_item_id`) REFERENCES `work_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`proposal_number`) REFERENCES `audit_proposals`(`number`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_proposal_sightings_proposal_number_idx` ON `audit_proposal_sightings` (`proposal_number`);--> statement-breakpoint
CREATE TABLE `audit_proposals` (
	`number` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`stage` text NOT NULL,
	`treatment` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `audits` ADD `unreadable_proposal_count` integer DEFAULT 0 NOT NULL;