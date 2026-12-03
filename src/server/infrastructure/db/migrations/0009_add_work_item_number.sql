CREATE TABLE `counters` (
	`name` text PRIMARY KEY NOT NULL,
	`last_value` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `work_items` ADD `number` integer;