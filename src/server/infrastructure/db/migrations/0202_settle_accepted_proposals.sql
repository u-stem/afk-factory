-- 扱いの `accepted` をなくす。タスクを足したかは、結んだタスクで見分ける。
-- 結んだタスクのない提案は、足したタスクが完全に消えたか、ほかの手段で直すと決めたものなので、もう一度タスクにしない。
UPDATE `audit_proposals` SET `treatment` = 'dismissed'
WHERE `treatment` = 'accepted'
  AND `number` NOT IN (SELECT `proposal_number` FROM `audit_proposal_work_items`);
--> statement-breakpoint
UPDATE `audit_proposals` SET `treatment` = 'open' WHERE `treatment` = 'accepted';
