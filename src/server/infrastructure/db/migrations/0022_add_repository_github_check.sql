ALTER TABLE `repositories` ADD `github_id` text;--> statement-breakpoint
ALTER TABLE `repositories` ADD `check_result` text;--> statement-breakpoint
ALTER TABLE `repositories` ADD `checked_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `repositories_product_github_id_unique` ON `repositories` (`product_id`,`github_id`) WHERE "repositories"."github_id" is not null;