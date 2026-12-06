CREATE TABLE `repository_ci_acceptances` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`github_id` text,
	`full_name` text NOT NULL,
	`choice` text NOT NULL,
	`accepted` text NOT NULL,
	`decided_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `repository_ci_acceptances_product_id_idx` ON `repository_ci_acceptances` (`product_id`);--> statement-breakpoint
ALTER TABLE `repositories` ADD `ci_exposure` text;--> statement-breakpoint
ALTER TABLE `repositories` ADD `ci_checked_at` integer;