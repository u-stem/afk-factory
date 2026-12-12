ALTER TABLE `review_handoffs` ADD `fix_rereview_outcome` text;--> statement-breakpoint
ALTER TABLE `review_handoffs` ADD `fix_rereview_run_id` text REFERENCES runs(id);--> statement-breakpoint
ALTER TABLE `review_handoffs` ADD `fix_rereview_decided_at` integer;