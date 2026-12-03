UPDATE `work_items` SET `number` = (
  SELECT COUNT(*) FROM `work_items` AS `earlier`
  WHERE `earlier`.`created_at` < `work_items`.`created_at`
    OR (`earlier`.`created_at` = `work_items`.`created_at` AND `earlier`.`id` <= `work_items`.`id`)
);
--> statement-breakpoint
INSERT INTO `counters` (`name`, `last_value`) VALUES ('work_item_number', (SELECT COUNT(*) FROM `work_items`));
