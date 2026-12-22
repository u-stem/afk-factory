-- Custom SQL migration file, put your code below! --
-- 表を足した時点で起動の記録にあるモデルの名前を、知らせ済みとして記録する。導入の時点であるモデルで、見直しの作業項目を足さないためである。
-- 補助の呼び出しに使ったモデルの名前も入れる。読めない JSON は、名前がないものとして読む。
INSERT OR IGNORE INTO `reviewed_models` (`model`, `recorded_at`)
SELECT `model`, unixepoch() * 1000
FROM `run_launches`
WHERE `model` IS NOT NULL
UNION
SELECT `name`.`value`, unixepoch() * 1000
FROM `run_launches`,
  json_each(CASE WHEN json_valid(`run_launches`.`used_models`) THEN `run_launches`.`used_models` ELSE '[]' END) AS `name`
WHERE `name`.`type` = 'text';
