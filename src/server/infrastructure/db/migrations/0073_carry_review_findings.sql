DROP INDEX `review_finding_handoffs_run_finding_unique`;--> statement-breakpoint
CREATE INDEX `review_finding_handoffs_run_finding_idx` ON `review_finding_handoffs` (`review_run_id`,`finding_index`);