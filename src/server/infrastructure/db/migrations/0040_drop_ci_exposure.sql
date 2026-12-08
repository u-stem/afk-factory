DROP TABLE `repository_ci_acceptances`;--> statement-breakpoint
ALTER TABLE `repositories` DROP COLUMN `ci_exposure`;--> statement-breakpoint
ALTER TABLE `repositories` DROP COLUMN `ci_checked_at`;--> statement-breakpoint
ALTER TABLE `repositories` DROP COLUMN `ci_actions_enabled`;