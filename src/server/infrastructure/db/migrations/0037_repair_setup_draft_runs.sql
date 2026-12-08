-- 初期設定の、案作りと承認の流れは、なくなった。その流れが残した実行と作業項目を、ふつうの失敗に直す。
-- 案作りの途中か、設定の案の承認待ちで、進行中か一時停止のままの項目を、失敗にする。履歴にも残す。
INSERT INTO `work_item_status_changes` (`work_item_id`, `from_status`, `to_status`, `changed_at`, `run_id`, `reason`, `actor`)
SELECT `runs`.`work_item_id`, `work_items`.`status`, 'failed', COALESCE(`runs`.`paused_at`, `runs`.`started_at`), `runs`.`id`, 'agent_error', 'factory'
FROM `runs`
JOIN `work_items` ON `work_items`.`id` = `runs`.`work_item_id`
WHERE `runs`.`result` IN ('running', 'paused')
  AND (`runs`.`phase` = 'drafting' OR `runs`.`pause_reason` = 'draft_approval')
  AND `work_items`.`status` IN ('running', 'paused');
--> statement-breakpoint
UPDATE `work_items` SET `status` = 'failed'
WHERE `status` IN ('running', 'paused')
  AND `id` IN (
    SELECT `work_item_id` FROM `runs`
    WHERE `result` IN ('running', 'paused')
      AND (`phase` = 'drafting' OR `pause_reason` = 'draft_approval')
  );
--> statement-breakpoint
UPDATE `runs` SET
  `result` = 'failed',
  `failure_kind` = 'agent_error',
  `failure_detail` = 'the run was left by the setup flow that asked a person to approve a draft, which no longer exists',
  `failed_check` = NULL,
  `finished_at` = COALESCE(`finished_at`, `paused_at`, `started_at`),
  `pause_reason` = NULL,
  `paused_at` = NULL,
  `resume_at` = NULL,
  `resume_requested_at` = NULL
WHERE `result` IN ('running', 'paused')
  AND (`phase` = 'drafting' OR `pause_reason` = 'draft_approval');
--> statement-breakpoint
UPDATE `runs` SET `phase` = 'preparing' WHERE `phase` = 'drafting';
--> statement-breakpoint
UPDATE `runs` SET `pause_reason` = NULL WHERE `pause_reason` = 'draft_approval';
--> statement-breakpoint
UPDATE `runs` SET `failure_kind` = 'agent_error' WHERE `failure_kind` IN ('invalid_draft', 'no_checks');
