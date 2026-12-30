-- Custom SQL migration file, put your code below! --
-- 列を足す前に、流し直しを断られたか、始まったことを確かめられなかった失敗にも、そのことを残す。
UPDATE `ci_repairs` SET `rerun_problem` = `reason` WHERE `reason` IN ('rerun_refused', 'rerun_missing') AND `rerun_at` IS NOT NULL;
