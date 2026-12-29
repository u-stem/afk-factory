-- 危険度の理由から、変更の大きさを外す。大きさだけで決まっていた段階は、同じ実行の要約に残る印から決め直す。
UPDATE `runs` SET
  `risk_tier` = CASE
    WHEN `risk_reasons` NOT IN ('["large_change"]', '["medium_change"]') THEN `risk_tier`
    WHEN EXISTS (
      SELECT 1 FROM json_each(`runs`.`change_summary`, '$.flags')
      WHERE json_extract(`value`, '$.kind') IN ('test_changed', 'tooling_config')
    ) THEN 'medium'
    ELSE 'low'
  END,
  `risk_reasons` = CASE
    WHEN `risk_reasons` = '["large_change"]' THEN (
      SELECT json_group_array(`kind`) FROM (
        SELECT json_extract(`value`, '$.kind') AS `kind`
        FROM json_each(`runs`.`change_summary`, '$.flags')
        WHERE `kind` IN ('test_changed', 'tooling_config')
        ORDER BY `kind`
      )
    )
    ELSE (
      SELECT json_group_array(`reason`) FROM (
        SELECT `value` AS `reason` FROM json_each(`runs`.`risk_reasons`)
        WHERE `value` NOT IN ('large_change', 'medium_change')
        ORDER BY `key`
      )
    )
  END
WHERE `risk_reasons` LIKE '%"large_change"%' OR `risk_reasons` LIKE '%"medium_change"%';
