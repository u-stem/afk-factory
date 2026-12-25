CREATE TABLE `failure_recording` (
	`subject` text PRIMARY KEY NOT NULL,
	`since` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `internal_error_counts` (
	`bucket_start` integer NOT NULL,
	`source` text NOT NULL,
	`kind` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`bucket_start`, `source`, `kind`)
);
