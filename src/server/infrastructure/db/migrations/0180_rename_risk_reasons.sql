-- 危険度の段階をやめ、注意が必要な変更を含むかだけにする。段階を理由にした記録の鍵を、新しい名前にそろえる。
UPDATE `audits` SET `basis` = 'caution' WHERE `basis` = 'high_risk';
--> statement-breakpoint
UPDATE `pre_pr_reviews` SET `forced_reason` = 'caution' WHERE `forced_reason` = 'risk';
--> statement-breakpoint
UPDATE `runs` SET `auto_review_reasons` = replace(`auto_review_reasons`, '"high_risk"', '"caution"') WHERE `auto_review_reasons` IS NOT NULL;
