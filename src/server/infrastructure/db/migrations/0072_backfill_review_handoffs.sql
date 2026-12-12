-- Custom SQL migration file, put your code below! --
-- 指摘を渡す機能の前に報告を残したレビューの実行は、判断済みとして記録する。機能が入った後の最初の回で、前のレビューの指摘が、依頼として並ばないようにするため。
INSERT INTO `review_handoffs` (`run_id`, `outcome`, `finding_count`, `decided_at`)
SELECT `id`, 'before_handoff', 0, COALESCE(`finished_at`, `started_at`)
FROM `runs`
WHERE `review_report` IS NOT NULL;
