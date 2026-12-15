-- Custom SQL migration file, put your code below! --
UPDATE `pre_pr_reviews` SET `forced_reason` = 'risk' WHERE `forced_by_risk` = 1;
