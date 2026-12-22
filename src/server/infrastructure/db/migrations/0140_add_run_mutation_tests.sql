CREATE TABLE `run_mutation_tests` (
	`run_id` text NOT NULL,
	`head_sha` text NOT NULL,
	`state` text NOT NULL,
	`outcome` text,
	`reason` text,
	`mutant_count` integer,
	`handed_count` integer,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`run_id`, `head_sha`),
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
