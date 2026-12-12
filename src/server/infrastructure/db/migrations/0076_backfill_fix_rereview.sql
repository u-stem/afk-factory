-- Custom SQL migration file, put your code below! --
-- 修正の後の再レビューを始める機能の前に、指摘を渡したレビューの実行は、判断済みとして記録する。
-- 機能が入った後の最初の回で、前に直した PR のレビューが、さかのぼって始まらないようにするため。
UPDATE `review_handoffs`
SET `fix_rereview_outcome` = 'before_fix_rereview',
    `fix_rereview_decided_at` = `decided_at`
WHERE `outcome` = 'handed_off'
  AND `fix_rereview_outcome` IS NULL;
