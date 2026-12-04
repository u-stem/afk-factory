UPDATE `work_items` SET `finished_at` = COALESCE(
  (
    SELECT `runs`.`finished_at` FROM `runs`
    WHERE `runs`.`work_item_id` = `work_items`.`id`
    ORDER BY `runs`.`attempt` DESC, `runs`.`id` DESC
    LIMIT 1
  ),
  `updated_at`
)
WHERE `status` IN ('done', 'canceled');
