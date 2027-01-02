ALTER TABLE `factory_settings` ADD `mcp_workflow_approval` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `runs` ADD `push_allowed_entry` text;