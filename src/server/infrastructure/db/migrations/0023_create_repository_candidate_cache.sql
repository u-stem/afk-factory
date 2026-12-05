CREATE TABLE `repository_candidate_cache` (
	`id` integer PRIMARY KEY NOT NULL,
	`fetched_at` integer NOT NULL,
	`items` text NOT NULL
);
