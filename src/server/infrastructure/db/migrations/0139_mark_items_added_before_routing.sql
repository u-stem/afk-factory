-- Custom SQL migration file, put your code below! --
-- ファクトリーが、画面、CLI、MCP から足した項目のパターンも選ぶようになる前からある項目に、判断を試みた印を書く。
-- 更新した直後に、待っている項目がまとめて判断にかかり、金額がかかるのを避けるためである。文を直すかやり直すと、判断にかかる。
-- 状態によらず書く。保留や失敗の項目も、待機中に戻ると判断にかかるためである。更新日時は変えない。
UPDATE `work_items`
SET `pattern_judged_at` = `updated_at`
WHERE `source` IN ('ui', 'cli', 'mcp')
  AND `pattern` IS NULL
  AND `pattern_chosen_by` IS NULL;
