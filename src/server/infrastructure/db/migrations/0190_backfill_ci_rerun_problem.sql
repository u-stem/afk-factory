-- Custom SQL migration file, put your code below! --
-- 列を足す前に、流し直しを断られたか、始まったことを確かめられなかった失敗にも、そのことを残す。
-- 列を足す前に落ち直した失敗は、`reason` が替わっていて元の理由が分からないので、NULL のまま残る。同じ先頭では、流し直してまた落ちたと伝え続ける。
UPDATE `ci_repairs` SET `rerun_problem` = `reason` WHERE `reason` IN ('rerun_refused', 'rerun_missing') AND `rerun_at` IS NOT NULL;
