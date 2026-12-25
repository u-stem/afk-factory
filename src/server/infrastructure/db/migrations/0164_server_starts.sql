CREATE TABLE `server_starts` (
	`id` integer PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`pid` integer NOT NULL,
	`reason` text NOT NULL,
	`ended_at` integer,
	`ended_by` text
);
