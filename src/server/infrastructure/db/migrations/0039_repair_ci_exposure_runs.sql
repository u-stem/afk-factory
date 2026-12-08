-- push の直前の CI の確かめと、一時停止の理由 `ci_exposure` は、なくなった。その確かめが止めた実行と作業項目を、ふつうの失敗に直す。
-- 進行中か一時停止のまま、その理由で止まっている項目を、失敗にする。履歴にも残す。やり直せば、最初から流し直す。
INSERT INTO `work_item_status_changes` (`work_item_id`, `from_status`, `to_status`, `changed_at`, `run_id`, `reason`, `actor`)
SELECT `runs`.`work_item_id`, `work_items`.`status`, 'failed', COALESCE(`runs`.`paused_at`, `runs`.`started_at`), `runs`.`id`, 'publish_failed', 'factory'
FROM `runs`
JOIN `work_items` ON `work_items`.`id` = `runs`.`work_item_id`
WHERE `runs`.`result` IN ('running', 'paused')
  AND `runs`.`pause_reason` = 'ci_exposure'
  AND `work_items`.`status` IN ('running', 'paused');
--> statement-breakpoint
UPDATE `work_items` SET `status` = 'failed'
WHERE `status` IN ('running', 'paused')
  AND `id` IN (
    SELECT `work_item_id` FROM `runs`
    WHERE `result` IN ('running', 'paused')
      AND `pause_reason` = 'ci_exposure'
  );
--> statement-breakpoint
UPDATE `runs` SET
  `result` = 'failed',
  `failure_kind` = 'publish_failed',
  `failure_detail` = 'the run was stopped by the CI exposure check before the push, which no longer exists',
  `failed_check` = NULL,
  `finished_at` = COALESCE(`finished_at`, `paused_at`, `started_at`),
  `pause_reason` = NULL,
  `paused_at` = NULL,
  `resume_at` = NULL,
  `resume_requested_at` = NULL
WHERE `result` IN ('running', 'paused')
  AND `pause_reason` = 'ci_exposure';
--> statement-breakpoint
UPDATE `runs` SET `pause_reason` = NULL WHERE `pause_reason` = 'ci_exposure';
