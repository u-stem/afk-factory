INSERT INTO `work_item_status_changes` (`work_item_id`, `from_status`, `to_status`, `changed_at`, `run_id`, `reason`, `actor`)
SELECT `runs`.`work_item_id`, 'failed', 'paused', COALESCE(`runs`.`finished_at`, `runs`.`started_at`), `runs`.`id`, 'factory_stopped', 'factory'
FROM `runs`
JOIN `work_items` ON `work_items`.`id` = `runs`.`work_item_id`
WHERE `runs`.`failure_kind` = 'interrupted'
  AND `work_items`.`status` = 'failed'
  AND `runs`.`id` = (
    SELECT `latest`.`id` FROM `runs` AS `latest`
    WHERE `latest`.`work_item_id` = `runs`.`work_item_id`
    ORDER BY `latest`.`attempt` DESC, `latest`.`id` DESC
    LIMIT 1
  );
--> statement-breakpoint
UPDATE `work_items` SET `status` = 'paused'
WHERE `id` IN (
  SELECT `work_item_id` FROM `work_item_status_changes`
  WHERE `reason` = 'factory_stopped' AND `from_status` = 'failed'
);
--> statement-breakpoint
UPDATE `runs` SET
  `result` = 'paused',
  `pause_reason` = 'factory_stopped',
  `paused_at` = COALESCE(`finished_at`, `started_at`),
  `failure_kind` = NULL,
  `failure_detail` = NULL,
  `failed_check` = NULL,
  `finished_at` = NULL
WHERE `id` IN (
  SELECT `run_id` FROM `work_item_status_changes`
  WHERE `reason` = 'factory_stopped' AND `from_status` = 'failed'
);
--> statement-breakpoint
UPDATE `runs` SET `failure_kind` = 'agent_error', `failed_check` = NULL WHERE `failure_kind` = 'interrupted';