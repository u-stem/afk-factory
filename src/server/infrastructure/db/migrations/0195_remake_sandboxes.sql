-- Custom SQL migration file, put your code below! --
-- 前の版が作った VM には、共有の複製が、書ける形で見えている。準備を終えていないものとして扱わせ、次に使うときに作り直させる。
UPDATE `run_sandboxes` SET `prepared_at` = NULL;
