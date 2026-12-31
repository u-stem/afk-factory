CREATE TABLE `run_mockup_revisions` (
	`run_id` text NOT NULL,
	`number` integer NOT NULL,
	`note` text NOT NULL,
	`places` text NOT NULL,
	`outcome` text,
	`reason` text,
	`html` text,
	`open_points` text,
	`digest` text,
	`cost_usd` real NOT NULL,
	`active_ms` integer NOT NULL,
	`requested_at` integer NOT NULL,
	`finished_at` integer,
	PRIMARY KEY(`run_id`, `number`),
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `run_mockup_revisions_open_unique` ON `run_mockup_revisions` (`run_id`) WHERE "run_mockup_revisions"."outcome" is null;