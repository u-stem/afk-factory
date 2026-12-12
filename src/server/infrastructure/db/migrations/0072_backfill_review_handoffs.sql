-- Custom SQL migration file, put your code below! --
-- 指摘を渡す機能の前に報告を残したレビューの実行と、機能を入れた時点で終わっていないレビューの実行は、判断済みとして記録する。
-- 機能が入った後の最初の回で、前のレビューの指摘が、依頼として並ばないようにするため。
-- 終わっていない実行は、実行中か一時停止の、レビューの項目の実行である。「PR のレビュー」が切れている間に終わったレビューも、判断の記録を持たないので、報告の列で拾う。
INSERT OR IGNORE INTO `review_handoffs` (`run_id`, `outcome`, `finding_count`, `decided_at`)
SELECT `runs`.`id`, 'before_handoff', 0, COALESCE(`runs`.`finished_at`, `runs`.`started_at`)
FROM `runs`
INNER JOIN `work_items` ON `work_items`.`id` = `runs`.`work_item_id`
WHERE `runs`.`review_report` IS NOT NULL
  OR (`work_items`.`kind` = 'review' AND `runs`.`result` IN ('running', 'paused'));
