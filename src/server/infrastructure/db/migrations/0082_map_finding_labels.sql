-- Custom SQL migration file, put your code below! --
-- 指摘の重さ(critical、major、minor)を、レビューコメントの印に直す。
-- 前の版が書いた値は、critical と major を must に、minor を nits に写す。
-- 値を持つ場所は2つある。指摘の出どころの表と、レビュー報告の JSON である。
UPDATE `review_finding_handoffs`
SET `label` = CASE `label`
  WHEN 'critical' THEN 'must'
  WHEN 'major' THEN 'must'
  WHEN 'minor' THEN 'nits'
END
WHERE `label` IN ('critical', 'major', 'minor');
--> statement-breakpoint
-- レビュー報告の JSON は、指摘ごとに、`severity` の欄を外して `label` の欄を足す。
-- 指摘の並びは、`json_each` の順のまま、配列に戻す。JSON として読めない値と、`findings` が配列でない値は、触らない。
UPDATE `runs`
SET `review_report` = json_set(
  `review_report`,
  '$.findings',
  json((
    SELECT json_group_array(
      json_set(
        json_remove(`finding`.`value`, '$.severity'),
        '$.label',
        CASE json_extract(`finding`.`value`, '$.severity')
          WHEN 'critical' THEN 'must'
          WHEN 'major' THEN 'must'
          WHEN 'minor' THEN 'nits'
          ELSE json_extract(`finding`.`value`, '$.severity')
        END
      )
    )
    FROM (
      SELECT `value` FROM json_each(`runs`.`review_report`, '$.findings') ORDER BY `key`
    ) AS `finding`
  ))
)
WHERE `review_report` IS NOT NULL
  AND json_valid(`review_report`)
  AND json_type(`review_report`, '$.findings') = 'array';
