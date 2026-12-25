CREATE TABLE `internal_error_surges` (
	`id` integer PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`threshold` integer NOT NULL,
	`ended_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `internal_error_surges_open_unique` ON `internal_error_surges` ((1)) WHERE "internal_error_surges"."ended_at" is null;