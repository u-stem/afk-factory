-- 流し方の行にある最後の結果を、履歴へ写す。次のマイグレーションが、元の列を消す。
-- 作業項目は、結果と同じ回が足したものだけを写す。項目を完全に消すと、その問題の行も消え、前の項目の行だけが残ることがあるためである。
-- 同じ回なら、項目を足してすぐに結果を書くので、10秒以内に収まる。
INSERT INTO `scheduled_check_results` (`repository_id`, `name`, `outcome`, `reason`, `finished_at`, `work_item_id`)
SELECT `c`.`repository_id`, `c`.`name`, `c`.`last_outcome`, `c`.`last_reason`, `c`.`last_finished_at`,
  CASE WHEN `c`.`last_outcome` = 'item_added' THEN (
    SELECT `p`.`work_item_id`
    FROM `scheduled_check_problems` AS `p`
    WHERE `p`.`repository_id` = `c`.`repository_id`
      AND `p`.`name` = `c`.`name`
      AND `p`.`added_at` BETWEEN `c`.`last_finished_at` - 10000 AND `c`.`last_finished_at`
    ORDER BY `p`.`added_at` DESC
    LIMIT 1
  ) END
FROM `scheduled_checks` AS `c`
WHERE `c`.`last_finished_at` IS NOT NULL AND `c`.`last_outcome` IS NOT NULL
ORDER BY `c`.`last_finished_at`, `c`.`id`;
--> statement-breakpoint
-- 流し直しの途中の行は、写した結果を、流し直しが書き換える。更新をまたいでも、1つの予定を1行にまとめるためである。
UPDATE `scheduled_checks`
SET `open_result_id` = (
  SELECT `r`.`id`
  FROM `scheduled_check_results` AS `r`
  WHERE `r`.`repository_id` = `scheduled_checks`.`repository_id`
    AND `r`.`name` = `scheduled_checks`.`name`
)
WHERE `network_attempts` <> 0
  OR `interruptions` <> 0
  -- 待つ間に人が入のまま保存すると、回数は 0 に戻り、流し直す時刻だけが残る。
  -- 結果を書かずにやり直す回も時刻を持つので、最後の結果からの間が、流し直しの決まった間(すぐ、1分、5分、15分)と同じものだけにする。
  OR `retry_at` - `last_finished_at` IN (0, 60000, 300000, 900000);
